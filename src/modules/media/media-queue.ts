import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';

export const MEDIA_QUEUE = 'media';
export const PROCESS_VIDEO_JOB = 'process-video';
export const CONVERT_VIDEO_JOB = 'convert-video';

/** A video or sound of the media library. */
export interface ProcessVideoJob {
  fileId: string;
}
/** A video for the home page (videos/video-converter.service.ts). */
export interface ConvertVideoJob {
  videoId: string;
}
export type MediaJob = ProcessVideoJob | ConvertVideoJob;

/** Hands uploaded videos and audio to the worker: one queue, so only one is worked on at a time. */
@Injectable()
export class MediaQueue {
  constructor(
    @InjectQueue(MEDIA_QUEUE) private readonly queue: Queue<MediaJob>,
  ) {}

  /** The job id is the file id, so a file is never queued twice. */
  async processVideo(fileId: string): Promise<void> {
    await this.queue.add(
      PROCESS_VIDEO_JOB,
      { fileId },
      {
        jobId: fileId,
        attempts: 2,
        backoff: { type: 'fixed', delay: 10_000 },
        removeOnComplete: true,
        removeOnFail: { age: 7 * 24 * 3_600 },
      },
    );
  }

  /**
   * Nothing happens while it is queued already. Its row says how far it is and whether it is tried
   * again, so the queue forgets it when it ends, well or not.
   */
  async convertVideo(videoId: string): Promise<void> {
    const before = await this.queue.getJob(videoId);
    if (await before?.isFailed()) await before?.remove();
    await this.queue.add(
      CONVERT_VIDEO_JOB,
      { videoId },
      { jobId: videoId, removeOnComplete: true, removeOnFail: true },
    );
  }
}
