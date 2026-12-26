import { Module } from '@nestjs/common';
import { StaffModule } from '../staff/staff.module.js';
import { TasksController } from './tasks.controller.js';
import { TasksService } from './tasks.service.js';

/** What staff give each other to do: /api/admin/tasks. */
@Module({
  imports: [StaffModule],
  controllers: [TasksController],
  providers: [TasksService],
  exports: [TasksService],
})
export class TasksModule {}
