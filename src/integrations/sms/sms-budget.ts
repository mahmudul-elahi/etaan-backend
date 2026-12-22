import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { html } from '@nestjs/mail';
import type { Env } from '../../core/config/env.validation.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { DAY, dhakaDay } from '../../core/time/dhaka-day.js';
import { MailService } from '../mail/mail.service.js';
import { SmsBudgetError, SmsDeliveryError, SmsSender } from './sms-sender.js';

/** From here on the shop is told, once a day. */
const WARN_AT = 0.8;

/**
 * Keeps every SMS of a day, codes and order messages together, under SMS_PER_DAY: the storefront's
 * server makes every request, so limits per visitor can't cap the bill. Counts before it sends, so
 * messages sent at the same time can't pass the limit either.
 */
export class SmsBudget extends SmsSender {
  private readonly logger = new Logger(SmsBudget.name);
  private readonly perDay: number;
  private readonly shop: string[];

  constructor(
    private readonly gateway: SmsSender,
    private readonly redis: RedisService,
    private readonly mail: MailService,
    config: ConfigService<Env, true>,
  ) {
    super();
    this.perDay = config.get('SMS_PER_DAY', { infer: true });
    this.shop = config.get('SHOP_EMAILS', { infer: true });
  }

  async send(to: string, message: string): Promise<void> {
    const key = `sms:sent:${dhakaDay(new Date())}`;
    const sent = await this.redis.increment(key, 2 * DAY);
    if (sent > this.perDay) {
      await this.redis.decrement(key);
      this.logger.error(
        `The daily SMS budget (${this.perDay}) is used up: no more are sent today`,
      );
      throw new SmsBudgetError();
    }
    try {
      await this.gateway.send(to, message);
    } catch (error) {
      // Not sent, so not paid for. An unclear answer counts: it may have been.
      if (error instanceof SmsDeliveryError && error.failure !== 'unknown')
        await this.redis.decrement(key);
      throw error;
    }
    if (sent >= this.perDay * WARN_AT) await this.warn(key, sent);
  }

  /** Never fails: the SMS it follows is sent. */
  private async warn(key: string, sent: number): Promise<void> {
    try {
      if (!(await this.redis.setIfAbsent(`${key}:warned`, '1', 2 * DAY)))
        return;
      this.logger.warn(`${sent} of ${this.perDay} SMS of today are used`);
      const text = `${sent} of today's ${this.perDay} SMS are used. When they run out, customers get no codes by SMS and no order messages until midnight. Raise SMS_PER_DAY on the server if this is real traffic.`;
      for (const to of this.shop)
        await this.mail.send(to, {
          subject: "Today's SMS budget is nearly used",
          text,
          html: html`<p>${text}</p>`.value,
        });
    } catch (error) {
      this.logger.error(
        `Could not warn about the SMS budget: ${(error as Error).message}`,
      );
    }
  }
}
