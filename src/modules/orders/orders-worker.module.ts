import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { OrderMessagesProcessor } from './order-messages.processor.js';
import { ORDER_MESSAGES_QUEUE } from './order-messages.service.js';

/** Sends the SMS and emails about orders. Loaded only where workers run (WorkersModule). */
@Module({
  imports: [BullModule.registerQueue({ name: ORDER_MESSAGES_QUEUE })],
  providers: [OrderMessagesProcessor],
})
export class OrdersWorkerModule {}
