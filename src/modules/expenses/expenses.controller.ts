import {
  Body,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { Repeatable } from '../../core/store-api/repeatable.decorator.js';
import { StoreController } from '../../core/store-api/store-controller.decorator.js';
import { StoreInput } from '../../core/store-api/store-input.pipe.js';
import {
  CurrentStaff,
  StaffCan,
  type SignedInStaff,
} from '../staff/staff.guard.js';
import {
  expenseCreateSchema,
  expenseListSchema,
  expenseUpdateSchema,
  repeatingCreateSchema,
  repeatingUpdateSchema,
  type ExpenseCreate,
  type ExpenseList,
  type ExpenseUpdate,
  type RepeatingCreate,
  type RepeatingUpdate,
} from './expense.schemas.js';
import { ExpensesService } from './expenses.service.js';

@StoreController('admin', 'Staff expenses')
export class ExpensesController {
  constructor(private readonly expenses: ExpensesService) {}

  @Get('expenses')
  @StaffCan('expenses.view')
  @ApiOperation({
    summary: 'Expenses, newest day first, and what they add up to',
  })
  list(@Query(new StoreInput(expenseListSchema)) query: ExpenseList) {
    return this.expenses.list(query);
  }

  @Post('expenses')
  @StaffCan('expenses.create')
  @Repeatable()
  @ApiOperation({ summary: 'Write down an expense' })
  create(
    @Body(new StoreInput(expenseCreateSchema)) body: ExpenseCreate,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.expenses.create(body, staff);
  }

  @Patch('expenses/:id')
  @StaffCan('expenses.edit')
  @ApiOperation({ summary: 'Save an expense' })
  update(
    @Param('id') id: string,
    @Body(new StoreInput(expenseUpdateSchema)) body: ExpenseUpdate,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.expenses.update(id, body, staff);
  }

  @Delete('expenses/:id')
  @HttpCode(204)
  @StaffCan('expenses.delete')
  @ApiOperation({ summary: 'Put an expense in the bin' })
  delete(@Param('id') id: string, @CurrentStaff() staff: SignedInStaff) {
    return this.expenses.delete(id, staff);
  }

  @Get('repeating-expenses')
  @StaffCan('expenses.view')
  @ApiOperation({ summary: 'Expenses of every month' })
  repeating() {
    return this.expenses.repeating();
  }

  @Post('repeating-expenses')
  @StaffCan('expenses.create')
  @Repeatable()
  @ApiOperation({ summary: 'Add an expense of every month' })
  createRepeating(
    @Body(new StoreInput(repeatingCreateSchema)) body: RepeatingCreate,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.expenses.createRepeating(body, staff);
  }

  @Patch('repeating-expenses/:id')
  @StaffCan('expenses.edit')
  @ApiOperation({ summary: 'Save an expense of every month' })
  updateRepeating(
    @Param('id') id: string,
    @Body(new StoreInput(repeatingUpdateSchema)) body: RepeatingUpdate,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.expenses.updateRepeating(id, body, staff);
  }

  @Delete('repeating-expenses/:id')
  @HttpCode(204)
  @StaffCan('expenses.delete')
  @ApiOperation({
    summary: 'Stop an expense of every month; what it added stays',
  })
  deleteRepeating(
    @Param('id') id: string,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.expenses.deleteRepeating(id, staff);
  }
}
