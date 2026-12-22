import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { PrismaService } from '../../core/database/prisma.service.js';
import type { OrderMessage } from '../../generated/prisma/client.js';
import { MailService } from '../../integrations/mail/mail.service.js';
import {
  SmsDeliveryError,
  SmsSender,
} from '../../integrations/sms/sms-sender.js';
import {
  ORDER_MESSAGES_QUEUE,
  type SendMessageJob,
} from './order-messages.service.js';

/**
 * Sends each message once. It is marked `sending` first; an SMS whose outcome is unclear stays
 * unsent rather than risk a second one. Email goes to the mail queue under the message's id, which
 * takes it once however often it is handed over.
 */
@Processor(ORDER_MESSAGES_QUEUE)
export class OrderMessagesProcessor extends WorkerHost {
  private readonly logger = new Logger(OrderMessagesProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sms: SmsSender,
    private readonly mail: MailService,
  ) {
    super();
  }

  async process(job: Job<SendMessageJob>): Promise<void> {
    const { messageId: id } = job.data;
    const [message] = await this.prisma.orderMessage.updateManyAndReturn({
      where: { id, status: 'pending' },
      data: { status: 'sending' },
    });
    if (!message) return;
    try {
      await this.deliver(message);
    } catch (error) {
      const again =
        canSendAgain(message, error) &&
        job.attemptsMade + 1 < (job.opts.attempts ?? 1);
      const reason = (error as Error).message.slice(0, 500);
      await this.prisma.orderMessage.update({
        where: { id },
        data: { status: again ? 'pending' : 'failed', error: reason },
      });
      // The queue tries again after a while.
      if (again) throw error;
      this.logger.error(
        `Gave up on ${message.channel} ${id} of order ${message.orderId}: ${reason}`,
      );
      return;
    }
    await this.prisma.orderMessage.update({
      where: { id },
      data: { status: 'sent', error: null },
    });
  }

  private async deliver(message: OrderMessage): Promise<void> {
    const { id, channel, recipient, subject, text, html } = message;
    if (channel === 'sms') await this.sms.send(recipient, text);
    else await this.mail.send(recipient, { subject, text, html }, { id });
  }
}

const canSendAgain = ({ channel }: OrderMessage, error: unknown) =>
  channel === 'email' ||
  (error instanceof SmsDeliveryError && error.failure === 'temporary');
