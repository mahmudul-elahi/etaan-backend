import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Queue } from 'bullmq';
import type { Env } from '../../core/config/env.validation.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import type { Order, Prisma } from '../../generated/prisma/client.js';
import {
  newOrderEmail,
  newsEmail,
  newsSms,
  type OrderNews,
  type OrderToTell,
} from './order-message-texts.js';

export const ORDER_MESSAGES_QUEUE = 'order-messages';
export const SEND_MESSAGE_JOB = 'send';
export interface SendMessageJob {
  messageId: string;
}

/** With the wait between them, about an hour. */
export const MESSAGE_ATTEMPTS = 8;

/**
 * SMS and emails about orders. `write` saves them in the transaction of the change they are about;
 * `send` hands them to the worker after the commit. What `send` misses (Redis was down, the server
 * stopped) the worker finds by itself within minutes.
 */
@Injectable()
export class OrderMessagesService {
  private readonly logger = new Logger(OrderMessagesService.name);
  private readonly storefront: string | undefined;
  private readonly shop: string[];
  private readonly bySms: boolean;

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(ORDER_MESSAGES_QUEUE)
    private readonly queue: Queue<SendMessageJob>,
    config: ConfigService<Env, true>,
  ) {
    this.storefront = config.get('STOREFRONT_URL', { infer: true });
    this.shop = config.get('SHOP_EMAILS', { infer: true });
    // Outside production they go to the log.
    this.bySms =
      config.get('NODE_ENV', { infer: true }) !== 'production' ||
      Boolean(config.get('ALPHA_SMS_API_KEY', { infer: true }));
  }

  /** Tells the customer by SMS (when the shop has an account for it), and by email when they gave one. */
  async writeNews(
    tx: Prisma.TransactionClient,
    news: OrderNews,
    order: OrderToTell,
  ) {
    const mail = newsEmail(news, order, this.storefront);
    await tx.orderMessage.createMany({
      data: [
        ...(this.bySms
          ? [
              {
                orderId: order.id,
                channel: 'sms' as const,
                recipient: order.phone,
                text: newsSms(news, order, this.storefront),
              },
            ]
          : []),
        ...(order.email
          ? [
              {
                orderId: order.id,
                channel: 'email' as const,
                recipient: order.email,
                ...mail,
              },
            ]
          : []),
      ],
    });
  }

  /** Tells the shop (SHOP_EMAILS) about a new order. */
  async writeNewOrder(
    tx: Prisma.TransactionClient,
    order: Order,
    pieces: number,
  ) {
    const mail = newOrderEmail(order, pieces, this.storefront);
    await tx.orderMessage.createMany({
      data: this.shop.map((recipient) => ({
        orderId: order.id,
        channel: 'email' as const,
        recipient,
        ...mail,
      })),
    });
  }

  /** After the commit. Never fails: the order is saved, and the worker looks again later. */
  async send(orderId: string): Promise<void> {
    try {
      const waiting = await this.prisma.orderMessage.findMany({
        where: { orderId, status: 'pending' },
        select: { id: true },
        orderBy: { createdAt: 'asc' },
      });
      await this.enqueue(waiting.map(({ id }) => id));
    } catch (error) {
      this.logger.error(
        `Could not queue the messages of an order: ${(error as Error).message}`,
      );
    }
  }

  /** The job id is the message's, so one that is queued already isn't queued twice. */
  async enqueue(messageIds: string[]): Promise<void> {
    await this.queue.addBulk(
      messageIds.map((messageId) => ({
        name: SEND_MESSAGE_JOB,
        data: { messageId },
        opts: {
          jobId: messageId,
          attempts: MESSAGE_ATTEMPTS,
          backoff: { type: 'exponential', delay: 30_000 },
          removeOnComplete: true,
          removeOnFail: true,
        },
      })),
    );
  }
}
