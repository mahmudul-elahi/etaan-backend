import { Module } from '@nestjs/common';
import { StaffModule } from '../staff/staff.module.js';
import { MessagesController } from './messages.controller.js';
import { MessagesService } from './messages.service.js';

/** Message templates for staff: /api/admin/messages. */
@Module({
  imports: [StaffModule],
  controllers: [MessagesController],
  providers: [MessagesService],
})
export class MessagesModule {}
