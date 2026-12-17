import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';

export const MEDIA_QUEUE = 'media';
export const PROCESS_VIDEO_JOB = 'process-video';

export interface ProcessVideoJob {
  fileId: string;
}

/** Hands uploaded videos and audio to the worker. */
@Injectable()
export class MediaQueue {
  constructor(
    @InjectQueue(MEDIA_QUEUE) private readonly queue: Queue<ProcessVideoJob>,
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
}
