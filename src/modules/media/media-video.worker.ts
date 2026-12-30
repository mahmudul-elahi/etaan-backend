import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Job } from 'bullmq';
import type { Env } from '../../core/config/env.validation.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { MediaStatus } from '../../generated/prisma/enums.js';
import { VideoConverter } from '../videos/video-converter.service.js';
import { VideosService } from '../videos/videos.service.js';
import { MEDIA_QUEUE, MediaQueue, type MediaJob } from './media-queue.js';
import { VideoProcessor } from './video-processor.service.js';

/** Runs the `media` queue's jobs: videos and audio of the media library, and videos for the home page. */
@Processor(MEDIA_QUEUE)
export class MediaVideoWorker
  extends WorkerHost
  implements OnApplicationBootstrap
{
  private readonly logger = new Logger(MediaVideoWorker.name);

  constructor(
    private readonly library: VideoProcessor,
    private readonly videos: VideosService,
    private readonly converter: VideoConverter,
    private readonly queue: MediaQueue,
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
  ) {
    super();
  }

  async onApplicationBootstrap() {
    this.worker.concurrency = this.config.get('MEDIA_VIDEO_CONCURRENCY', {
      infer: true,
    });
    // Files whose job was lost (Redis emptied, or uploaded before the queue existed).
    // Their job ids are their file ids, so files still queued are not added twice.
    const pending = await this.prisma.mediaFile.findMany({
      where: { status: MediaStatus.PROCESSING },
      select: { id: true },
    });
    for (const { id } of pending) await this.queue.processVideo(id);
    await this.videos.startWaiting();
  }

  async process({ data }: Job<MediaJob>): Promise<void> {
    if ('videoId' in data) await this.converter.convert(data.videoId);
    else await this.library.process(data.fileId);
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<MediaJob> | undefined, error: Error) {
    // VideoConverter writes down itself what became of a video.
    if (!job || 'videoId' in job.data) return;
    this.logger.error(
      `Processing media ${job.data.fileId} failed (attempt ${job.attemptsMade}): ${error.message}`,
    );
    if (job.attemptsMade >= (job.opts.attempts ?? 1))
      await this.library.markFailed(job.data.fileId);
  }
}
