import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';
import {
  MAIL_QUEUE,
  MAIL_SEND_JOB,
  type MailJobData,
  type RenderedMail,
} from './mail.constants.js';
import { MailTransportService } from './mail-transport.service.js';

export interface SendMailOptions {
  /**
   * The message holds a secret (a sign-in code, a reset link): its job is removed from Redis
   * as soon as it is delivered, and an hour after it finally fails.
   */
  sensitive?: boolean;
}

const DAY_SECONDS = 24 * 3_600;

/**
 * Queues outgoing email; the mail worker delivers it with retries, off the request path.
 * Features render their own messages (escape user input with `escapeHtml()`) and pass them here.
 */
@Injectable()
export class MailService {
  constructor(
    @InjectQueue(MAIL_QUEUE) private readonly queue: Queue<MailJobData>,
    private readonly transport: MailTransportService,
  ) {}

  /** Whether mail can be delivered: SMTP is set up, or (outside production) it goes to the log. */
  isConfigured(): boolean {
    return this.transport.route !== 'none';
  }

  async send(
    to: string,
    mail: RenderedMail,
    { sensitive = false }: SendMailOptions = {},
  ): Promise<void> {
    await this.queue.add(
      MAIL_SEND_JOB,
      { to, mail },
      {
        attempts: 5,
        backoff: { type: 'exponential', delay: 5_000 },
        removeOnComplete: sensitive ? true : { age: DAY_SECONDS },
        removeOnFail: { age: sensitive ? 3_600 : 7 * DAY_SECONDS },
      },
    );
  }
}
