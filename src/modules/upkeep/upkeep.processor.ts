import {
  InjectQueue,
  OnWorkerEvent,
  Processor,
  WorkerHost,
} from '@nestjs/bullmq';
import { Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Job, Queue } from 'bullmq';
import type { Env } from '../../core/config/env.validation.js';
import { DAY } from '../../core/time/dhaka-day.js';
import { UpkeepService } from './upkeep.service.js';

export const UPKEEP_QUEUE = 'upkeep';

const MINUTE = 60_000;

/** How often each task runs. The queue runs it once each time, however many workers there are. */
const TASKS = {
  messages: MINUTE,
  due: MINUTE,
  bags: 60 * MINUTE,
  videos: 60 * MINUTE,
  photos: DAY,
  bin: DAY,
};
type Task = keyof typeof TASKS;

@Processor(UPKEEP_QUEUE)
export class UpkeepProcessor
  extends WorkerHost
  implements OnApplicationBootstrap
{
  private readonly logger = new Logger(UpkeepProcessor.name);

  constructor(
    private readonly upkeep: UpkeepService,
    @InjectQueue(UPKEEP_QUEUE) private readonly queue: Queue,
    private readonly config: ConfigService<Env, true>,
  ) {
    super();
  }

  async onApplicationBootstrap(): Promise<void> {
    if (!this.config.get('UPKEEP_ENABLED', { infer: true })) return;
    // Redis keeps the schedule of a task that an update took away.
    for (const { key } of await this.queue.getJobSchedulers())
      if (!(key in TASKS)) await this.queue.removeJobScheduler(key);
    for (const [task, every] of Object.entries(TASKS))
      await this.queue.upsertJobScheduler(
        task,
        { every },
        {
          name: task,
          opts: { removeOnComplete: true, removeOnFail: { count: 20 } },
        },
      );
  }

  async process(job: Job): Promise<void> {
    switch (job.name as Task) {
      case 'messages':
        return this.upkeep.sendForgottenMessages();
      case 'due':
        return this.upkeep.doWhatIsDue();
      case 'bin':
        return this.upkeep.emptyBin();
      case 'bags':
        return this.upkeep.removeOldBags();
      case 'videos':
        return this.upkeep.removeOldVideos();
      case 'photos':
        return this.upkeep.removeUnconfirmedUploads();
    }
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error) {
    // It runs again at its next time.
    this.logger.error(`Upkeep "${job?.name}" failed: ${error.message}`);
  }
}
