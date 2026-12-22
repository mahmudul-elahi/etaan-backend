import { Global, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../core/config/env.validation.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { MailService } from '../mail/mail.service.js';
import { AlphaSmsSender } from './alpha-sms.sender.js';
import { ConsoleSmsSender } from './console-sms.sender.js';
import { NoSmsSender } from './no-sms.sender.js';
import { SmsBudget } from './sms-budget.js';
import { SmsSender } from './sms-sender.js';

/** The gateway itself, without the daily budget. Features inject `SmsSender`. */
export const SMS_GATEWAY = Symbol('SMS_GATEWAY');

/**
 * Provides `SmsSender`: Alpha SMS when ALPHA_SMS_API_KEY is set. Without it messages are printed to
 * the log, but in production none are sent at all: whoever reads the log could sign in as anyone.
 */
@Global()
@Module({
  providers: [
    {
      provide: SMS_GATEWAY,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>): SmsSender => {
        const apiKey = config.get('ALPHA_SMS_API_KEY', { infer: true });
        if (apiKey) {
          return new AlphaSmsSender({
            apiKey,
            senderId: config.get('ALPHA_SMS_SENDER_ID', { infer: true }),
          });
        }
        if (config.get('NODE_ENV', { infer: true }) === 'production') {
          new Logger('SmsModule').warn(
            'ALPHA_SMS_API_KEY is not set: no SMS are sent',
          );
          return new NoSmsSender();
        }
        new Logger('SmsModule').warn(
          'ALPHA_SMS_API_KEY is not set: SMS messages are printed to the log, not sent',
        );
        return new ConsoleSmsSender();
      },
    },
    {
      provide: SmsSender,
      inject: [SMS_GATEWAY, RedisService, MailService, ConfigService],
      useFactory: (
        gateway: SmsSender,
        redis: RedisService,
        mail: MailService,
        config: ConfigService<Env, true>,
      ) => new SmsBudget(gateway, redis, mail, config),
    },
  ],
  exports: [SmsSender],
})
export class SmsModule {}
