import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Mailer } from '@nestjs/mail';
import type { Job } from 'bullmq';
import type { Env } from '../../core/config/env.validation.js';
import {
  MAIL_QUEUE,
  MAIL_SEND_JOB,
  type MailJobData,
} from './mail.constants.js';
import { mailRoute } from './mail-transport.js';

@Processor(MAIL_QUEUE)
export class MailProcessor extends WorkerHost {
  private readonly logger = new Logger(MailProcessor.name);

  constructor(
    private readonly mailer: Mailer,
    private readonly config: ConfigService<Env, true>,
  ) {
    super();
  }

  /** Throws when delivery fails, so the queue retries the job. */
  async process(job: Job<MailJobData>): Promise<void> {
    if (job.name !== MAIL_SEND_JOB)
      throw new Error(`Unknown mail job: ${job.name}`);
    if (mailRoute(this.config) === 'none')
      throw new Error('Email is not set up: set SMTP_HOST');
    const { to, mail } = job.data;
    await this.mailer.send({ to, ...mail });
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error) {
    this.logger.error(
      `Mail job ${job?.id ?? '-'} failed after ${job?.attemptsMade ?? 0} attempt(s): ${error.message}`,
    );
  }
}
