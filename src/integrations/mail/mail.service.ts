import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Queue } from 'bullmq';
import type { Env } from '../../core/config/env.validation.js';
import {
  MAIL_QUEUE,
  MAIL_SEND_JOB,
  type MailJobData,
  type RenderedMail,
} from './mail.constants.js';
import { mailRoute } from './mail-transport.js';

export interface SendMailOptions {
  /**
   * The message holds a secret (a sign-in code, a reset link): its job is removed from Redis
   * as soon as it is delivered, and an hour after it finally fails.
   */
  sensitive?: boolean;
  /** The message's own id: sent again with the same one within a day, it isn't mailed twice. */
  id?: string;
}

const DAY_SECONDS = 24 * 3_600;

/**
 * Queues outgoing email; the mail worker delivers it with retries, off the request path.
 * Features render their own messages (build HTML with `@nestjs/mail`'s `html` tag, which escapes
 * what it is given) and pass them here.
 */
@Injectable()
export class MailService {
  constructor(
    @InjectQueue(MAIL_QUEUE) private readonly queue: Queue<MailJobData>,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** Whether mail can be delivered: SMTP is set up, or (outside production) it goes to the log. */
  isConfigured(): boolean {
    return mailRoute(this.config) !== 'none';
  }

  async send(
    to: string,
    mail: RenderedMail,
    { sensitive = false, id }: SendMailOptions = {},
  ): Promise<void> {
    await this.queue.add(
      MAIL_SEND_JOB,
      { to, mail },
      {
        jobId: id,
        attempts: 5,
        backoff: { type: 'exponential', delay: 5_000 },
        removeOnComplete: sensitive ? true : { age: DAY_SECONDS },
        removeOnFail: { age: sensitive ? 3_600 : 7 * DAY_SECONDS },
      },
    );
  }
}
