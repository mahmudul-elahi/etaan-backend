import { Global, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../core/config/env.validation.js';
import { AlphaSmsSender } from './alpha-sms.sender.js';
import { ConsoleSmsSender } from './console-sms.sender.js';
import { SmsSender } from './sms-sender.js';

/**
 * Provides `SmsSender`: Alpha SMS when ALPHA_SMS_API_KEY is set, otherwise (outside
 * production only) a sender that just logs the message.
 */
@Global()
@Module({
  providers: [
    {
      provide: SmsSender,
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
          // Logging codes in production would let anyone with log access sign in as anyone.
          throw new Error('ALPHA_SMS_API_KEY is required in production');
        }
        new Logger('SmsModule').warn(
          'ALPHA_SMS_API_KEY is not set: SMS messages are printed to the log, not sent',
        );
        return new ConsoleSmsSender();
      },
    },
  ],
  exports: [SmsSender],
})
export class SmsModule {}
