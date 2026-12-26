import { Body, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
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
  taskCreateSchema,
  taskDoneSchema,
  taskListSchema,
  taskUpdateSchema,
  type TaskCreate,
  type TaskList,
  type TaskUpdate,
} from './task.schemas.js';
import { TasksService } from './tasks.service.js';

@StoreController('admin/tasks', 'Staff tasks')
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @Get()
  @StaffCan('tasks.view')
  @ApiOperation({ summary: 'Tasks, the earliest due first' })
  list(
    @Query(new StoreInput(taskListSchema)) query: TaskList,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.tasks.list(query, staff);
  }

  @Get('people')
  @StaffCan('tasks.view')
  @ApiOperation({ summary: 'Who can get a task' })
  people() {
    return this.tasks.people();
  }

  @Post()
  @StaffCan('tasks.create')
  @Repeatable()
  @ApiOperation({ summary: 'Give someone a task' })
  create(
    @Body(new StoreInput(taskCreateSchema)) body: TaskCreate,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.tasks.create(body, staff);
  }

  @Patch(':id')
  @StaffCan('tasks.edit')
  @ApiOperation({ summary: 'Save a task' })
  update(
    @Param('id') id: string,
    @Body(new StoreInput(taskUpdateSchema)) body: TaskUpdate,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.tasks.update(id, body, staff);
  }

  @Post(':id/done')
  @HttpCode(200)
  @StaffCan('tasks.edit')
  @ApiOperation({ summary: 'Tick a task, or open it again' })
  setDone(
    @Param('id') id: string,
    @Body(new StoreInput(taskDoneSchema)) { done }: { done: boolean },
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.tasks.setDone(id, done, staff);
  }
}
