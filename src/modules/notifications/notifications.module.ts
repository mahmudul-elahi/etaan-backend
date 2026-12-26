import { Module } from '@nestjs/common';
import { StaffModule } from '../staff/staff.module.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';

/** The staff console's bell. Whatever rings it calls `notify` in notify.ts. */
@Module({
  imports: [StaffModule],
  controllers: [NotificationsController],
  providers: [NotificationsService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
