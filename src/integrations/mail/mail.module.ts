import { BullModule } from '@nestjs/bullmq';
import { Global, Module } from '@nestjs/common';
import { MAIL_QUEUE } from './mail.constants.js';
import { MailService } from './mail.service.js';
import { MailTransportService } from './mail-transport.service.js';

/**
 * Provides `MailService`, which queues email. Delivery runs in MailWorkerModule, loaded only
 * where workers run (WorkersModule).
 */
@Global()
@Module({
  imports: [BullModule.registerQueue({ name: MAIL_QUEUE })],
  providers: [MailService, MailTransportService],
  exports: [MailService, MailTransportService],
})
export class MailModule {}
