import { BullModule } from '@nestjs/bullmq';
import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MailModule as NestMailModule } from '@nestjs/mail';
import type { Env } from '../../core/config/env.validation.js';
import { MAIL_QUEUE } from './mail.constants.js';
import { MailService } from './mail.service.js';
import { mailTransport } from './mail-transport.js';

/**
 * Provides `MailService`, which queues email, and `@nestjs/mail`'s `Mailer`, which delivers it.
 * Delivery runs in MailWorkerModule, loaded only where workers run (WorkersModule).
 */
@Global()
@Module({
  imports: [
    BullModule.registerQueue({ name: MAIL_QUEUE }),
    NestMailModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        transport: mailTransport(config),
        from: config.get('SMTP_FROM', { infer: true }),
        // The queue retries, with its own backoff, and survives restarts.
        retry: false,
      }),
    }),
  ],
  providers: [MailService],
  exports: [MailService],
})
export class MailModule {}
