import { Body, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { StoreController } from '../../core/store-api/store-controller.decorator.js';
import { StoreInput } from '../../core/store-api/store-input.pipe.js';
import {
  CurrentStaff,
  StaffCan,
  type SignedInStaff,
} from '../staff/staff.guard.js';
import {
  unfinishedListSchema,
  unfinishedResultSchema,
  UnfinishedService,
  type UnfinishedCall,
  type UnfinishedList,
} from './unfinished.service.js';

@StoreController('admin/unfinished-checkouts', 'Staff orders')
export class UnfinishedController {
  constructor(private readonly unfinished: UnfinishedService) {}

  @Get()
  @StaffCan('orders.view')
  @ApiOperation({ summary: 'Checkouts nobody finished, newest first' })
  list(@Query(new StoreInput(unfinishedListSchema)) query: UnfinishedList) {
    return this.unfinished.list(query);
  }

  @Get(':id')
  @StaffCan('orders.view')
  @ApiOperation({ summary: 'One unfinished checkout' })
  one(@Param('id') id: string) {
    return this.unfinished.one(id);
  }

  @Post(':id/result')
  @HttpCode(200)
  @StaffCan('orders.notes')
  @ApiOperation({ summary: 'What came of calling them' })
  setResult(
    @Param('id') id: string,
    @Body(new StoreInput(unfinishedResultSchema)) body: UnfinishedCall,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.unfinished.setResult(id, body, staff);
  }
}
