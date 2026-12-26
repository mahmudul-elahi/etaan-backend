import { Body, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { Repeatable } from '../../core/store-api/repeatable.decorator.js';
import { StoreController } from '../../core/store-api/store-controller.decorator.js';
import { notFound } from '../../core/store-api/store-error.js';
import { StoreInput } from '../../core/store-api/store-input.pipe.js';
import {
  CurrentStaff,
  StaffCan,
  type SignedInStaff,
} from '../staff/staff.guard.js';
import {
  binListSchema,
  itemActionSchema,
  itemIdsSchema,
  type BinList,
} from './item.schemas.js';
import { ItemsService } from './items.service.js';

@StoreController('admin', 'Bin and lists')
export class ItemsController {
  constructor(private readonly items: ItemsService) {}

  /** Which permission it takes depends on the list and the action. */
  @Post('items/:kind/:action')
  @HttpCode(200)
  @StaffCan()
  @Repeatable()
  @ApiOperation({
    summary: 'Switch on or off, copy, delete or restore up to 100 things',
  })
  run(
    @Param('kind') kind: string,
    @Param('action') name: string,
    @Body(new StoreInput(itemIdsSchema)) { ids }: { ids: string[] },
    @CurrentStaff() staff: SignedInStaff,
  ) {
    const action = itemActionSchema.safeParse(name);
    if (!action.success) throw notFound('This action does not exist.');
    return this.items.run(kind, action.data, ids, staff);
  }

  @Get('bin')
  @StaffCan('bin.view')
  @ApiOperation({ summary: 'What was deleted in the last 30 days' })
  bin(
    @Query(new StoreInput(binListSchema)) query: BinList,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.items.bin(query, staff);
  }
}
