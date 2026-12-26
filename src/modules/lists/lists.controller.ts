import { Body, Get, Param, Post, Put } from '@nestjs/common';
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
  entryCreateSchema,
  listSchema,
  type EntryCreate,
  type ListInput,
} from './list.schemas.js';
import { ListsService } from './lists.service.js';

@StoreController('admin/lists', 'Shop lists')
export class ListsController {
  constructor(private readonly lists: ListsService) {}

  @Get()
  @StaffCan()
  @ApiOperation({
    summary: 'All eight lists, with how often each entry is used',
  })
  all() {
    return this.lists.all();
  }

  @Put(':kind')
  @StaffCan('settings.edit')
  @ApiOperation({ summary: 'Save a whole list, in order' })
  save(
    @Param('kind') kind: string,
    @Body(new StoreInput(listSchema)) body: ListInput,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.lists.save(kind, body, staff);
  }

  @Post(':kind')
  @StaffCan('settings.edit')
  @Repeatable()
  @ApiOperation({ summary: 'Add one entry at the end' })
  add(
    @Param('kind') kind: string,
    @Body(new StoreInput(entryCreateSchema)) body: EntryCreate,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.lists.add(kind, body, staff);
  }
}
