import { Body, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { StoreController } from '../../core/store-api/store-controller.decorator.js';
import { StoreInput } from '../../core/store-api/store-input.pipe.js';
import {
  CurrentStaff,
  StaffCan,
  type SignedInStaff,
} from '../staff/staff.guard.js';
import { AdminOrdersService } from './admin-orders.service.js';
import {
  adminOrderListSchema,
  contactSchema,
  moveSchema,
  noteSchema,
  settleSchema,
  type AdminOrderList,
  type Contact,
  type Move,
  type Note,
} from './order.schemas.js';

@StoreController('admin/orders', 'Staff orders')
export class AdminOrdersController {
  constructor(private readonly orders: AdminOrdersService) {}

  @Get()
  @StaffCan('orders.view')
  @ApiOperation({ summary: 'Orders, newest first, 50 per page' })
  list(@Query(new StoreInput(adminOrderListSchema)) query: AdminOrderList) {
    return this.orders.list(query);
  }

  @Get('counts')
  @StaffCan('orders.view')
  @ApiOperation({ summary: 'How many wait for each kind of work' })
  counts() {
    return this.orders.counts();
  }

  @Post('settle')
  @HttpCode(200)
  @StaffCan('orders.settle')
  @ApiOperation({ summary: 'The courier paid for these' })
  settle(
    @Body(new StoreInput(settleSchema)) { ids }: { ids: string[] },
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.orders.settle(ids, staff);
  }

  @Get(':id')
  @StaffCan('orders.view')
  @ApiOperation({ summary: 'One order, with its notes' })
  one(@Param('id') id: string) {
    return this.orders.one(id);
  }

  /** Which permission it takes depends on the step: see order-moves.ts. */
  @Post(':id/status')
  @HttpCode(200)
  @StaffCan('orders.view')
  @ApiOperation({ summary: 'The next step of the parcel' })
  move(
    @Param('id') id: string,
    @Body(new StoreInput(moveSchema)) body: Move,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.orders.move(id, body, staff);
  }

  @Patch(':id/contact')
  @StaffCan('orders.edit')
  @ApiOperation({ summary: 'Change who gets it and where, until it ships' })
  setContact(
    @Param('id') id: string,
    @Body(new StoreInput(contactSchema)) body: Contact,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.orders.setContact(id, body, staff);
  }

  @Post(':id/notes')
  @HttpCode(200)
  @StaffCan('orders.notes')
  @ApiOperation({ summary: 'Write a note for the team' })
  addNote(
    @Param('id') id: string,
    @Body(new StoreInput(noteSchema)) body: Note,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.orders.addNote(id, body, staff);
  }
}
