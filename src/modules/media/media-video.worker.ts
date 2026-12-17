import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Job } from 'bullmq';
import type { Env } from '../../core/config/env.validation.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { MediaStatus } from '../../generated/prisma/enums.js';
import {
  MEDIA_QUEUE,
  MediaQueue,
  PROCESS_VIDEO_JOB,
  type ProcessVideoJob,
} from './media-queue.js';
import { VideoProcessor } from './video-processor.service.js';

/** Runs the `media` queue's jobs: video and audio processing. */
@Processor(MEDIA_QUEUE)
export class MediaVideoWorker
  extends WorkerHost
  implements OnApplicationBootstrap
{
  private readonly logger = new Logger(MediaVideoWorker.name);

  constructor(
    private readonly videos: VideoProcessor,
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
  }

  async process(job: Job<ProcessVideoJob>): Promise<void> {
    if (job.name !== PROCESS_VIDEO_JOB)
      throw new Error(`Unknown media job: ${job.name}`);
    await this.videos.process(job.data.fileId);
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<ProcessVideoJob> | undefined, error: Error) {
    if (!job) return;
    this.logger.error(
      `Processing media ${job.data.fileId} failed (attempt ${job.attemptsMade}): ${error.message}`,
    );
    if (job.attemptsMade >= (job.opts.attempts ?? 1))
      await this.videos.markFailed(job.data.fileId);
  }
}
