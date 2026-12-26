import { Module } from '@nestjs/common';
import { StaffModule } from '../staff/staff.module.js';
import { ExpensesController } from './expenses.controller.js';
import { ExpensesService } from './expenses.service.js';

/** What the shop spends: /api/admin/expenses and /api/admin/repeating-expenses. */
@Module({
  imports: [StaffModule],
  controllers: [ExpensesController],
  providers: [ExpensesService],
  exports: [ExpensesService],
})
export class ExpensesModule {}
