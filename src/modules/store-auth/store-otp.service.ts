import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../core/config/env.validation.js';
import type { Identifier } from '../../core/identifier/identifier.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { StoreError } from '../../core/store-api/store-error.js';
import { DAY, dhakaDay } from '../../core/time/dhaka-day.js';
import { OtpService, type OtpPurpose } from '../auth/otp/otp.service.js';

const cannotSend = () =>
  new StoreError(503, 'OTP_UNAVAILABLE', 'Codes cannot be sent right now.');

/**
 * One-time codes by the storefront's rules: a budget per day for email (SmsBudget has the one for
 * SMS), and its error codes.
 */
@Injectable()
export class StoreOtpService {
  private readonly logger = new Logger(StoreOtpService.name);
  private readonly resendAfter: number;
  private readonly emailsPerDay: number;

  constructor(
    private readonly otp: OtpService,
    private readonly redis: RedisService,
    config: ConfigService<Env, true>,
  ) {
    this.resendAfter = config.get('OTP_RESEND_COOLDOWN_SECONDS', {
      infer: true,
    });
    this.emailsPerDay = config.get('OTP_EMAIL_PER_DAY', { infer: true });
  }

  /** The answer is the same whether or not anyone has this address. */
  async send(identifier: Identifier, purpose: OtpPurpose) {
    // Checked before and counted after, so requests refused by the cooldown don't use it up.
    const key = `store:otp-emails:${dhakaDay(new Date())}`;
    const byEmail = identifier.type === 'email';
    if (byEmail && Number(await this.redis.get(key)) >= this.emailsPerDay) {
      this.logger.error(
        'The daily limit of codes by email is reached: no more are sent today',
      );
      throw cannotSend();
    }
    try {
      await this.otp.send(identifier, purpose);
    } catch (error) {
      // The gateway failed or the day's SMS are used up; the reason is in the log.
      throw error instanceof ServiceUnavailableException ? cannotSend() : error;
    }
    if (byEmail) await this.redis.increment(key, 2 * DAY);
    return { resendAfter: this.resendAfter };
  }

  /** Throws unless this is the right code. */
  async check(identifier: Identifier, code: string, purpose: OtpPurpose) {
    const result = await this.otp.check(identifier, code, purpose);
    if (result === 'incorrect')
      throw new StoreError(422, 'OTP_INCORRECT', 'The code is not correct.');
    if (result === 'invalidated')
      throw new StoreError(422, 'OTP_INVALIDATED', 'Ask for a new code.');
  }
}
