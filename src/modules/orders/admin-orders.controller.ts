import {
  Body,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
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
import { AdminOrdersService } from './admin-orders.service.js';
import { OrderDeskService } from './order-desk.service.js';
import {
  adminOrderListSchema,
  callSchema,
  contactSchema,
  customerLookupSchema,
  labelsSchema,
  linesSchema,
  moveSchema,
  noteSchema,
  orderBulkSchema,
  orderCreateSchema,
  orderExportSchema,
  quoteSchema,
  settleSchema,
  type AdminOrderList,
  type Call,
  type Contact,
  type Labels,
  type LinesChange,
  type Move,
  type Note,
  type OrderBulk,
  type OrderCreate,
  type OrderFilters,
  type Quote,
} from './order.schemas.js';

@StoreController('admin/orders', 'Staff orders')
export class AdminOrdersController {
  constructor(
    private readonly orders: AdminOrdersService,
    private readonly desk: OrderDeskService,
  ) {}

  @Get()
  @StaffCan('orders.view')
  @ApiOperation({ summary: 'Orders, newest first' })
  list(@Query(new StoreInput(adminOrderListSchema)) query: AdminOrderList) {
    return this.orders.list(query);
  }

  @Get('counts')
  @StaffCan('orders.view')
  @ApiOperation({ summary: 'How many wait for each kind of work' })
  counts() {
    return this.orders.counts();
  }

  @Get('assignees')
  @StaffCan('orders.view')
  @ApiOperation({ summary: 'Who can be given an order' })
  assignees() {
    return this.desk.assignees();
  }

  @Get('export')
  @StaffCan('orders.export')
  @ApiOperation({ summary: 'The filtered list, up to 5000 orders' })
  export(
    @Query(new StoreInput(orderExportSchema)) query: OrderFilters,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.desk.export(query, staff);
  }

  @Post('quote')
  @HttpCode(200)
  @StaffCan('orders.view')
  @ApiOperation({ summary: 'What items would cost, and how many there are' })
  quote(@Body(new StoreInput(quoteSchema)) body: Quote) {
    return this.desk.quote(body);
  }

  /** A POST, so the number is in no address and no log. */
  @Post('customer')
  @HttpCode(200)
  @StaffCan('orders.create')
  @ApiOperation({ summary: 'Who has this phone number' })
  customer(
    @Body(new StoreInput(customerLookupSchema)) { phone }: { phone: string },
  ) {
    return this.desk.customer(phone);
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

  /** Which permission it takes depends on the step. */
  @Post('bulk')
  @HttpCode(200)
  @StaffCan('orders.view')
  @Repeatable()
  @ApiOperation({ summary: 'Confirm, pack or ship up to 50 orders' })
  bulk(
    @Body(new StoreInput(orderBulkSchema)) body: OrderBulk,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.orders.bulk(body, staff);
  }

  @Post()
  @StaffCan('orders.create')
  @Repeatable()
  @ApiOperation({
    summary: 'An order staff took by phone, message or in person',
  })
  create(
    @Body(new StoreInput(orderCreateSchema)) body: OrderCreate,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.desk.create(body, staff);
  }

  @Get(':id')
  @StaffCan('orders.view')
  @ApiOperation({ summary: 'One order, with its notes, calls and payments' })
  one(@Param('id') id: string, @CurrentStaff() staff: SignedInStaff) {
    return this.orders.one(id, staff);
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

  @Put(':id/lines')
  @StaffCan('orders.edit')
  @ApiOperation({ summary: 'Change the items, until it is packed' })
  setLines(
    @Param('id') id: string,
    @Body(new StoreInput(linesSchema)) body: LinesChange,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.desk.setLines(id, body, staff);
  }

  @Post(':id/calls')
  @HttpCode(200)
  @StaffCan('orders.notes')
  @ApiOperation({
    summary: 'Write down a call; "confirmed" confirms the order',
  })
  addCall(
    @Param('id') id: string,
    @Body(new StoreInput(callSchema)) body: Call,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.desk.addCall(id, body, staff);
  }

  @Patch(':id/labels')
  @StaffCan('orders.edit')
  @ApiOperation({ summary: 'Set its tags and who looks after it' })
  setLabels(
    @Param('id') id: string,
    @Body(new StoreInput(labelsSchema)) body: Labels,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.desk.setLabels(id, body, staff);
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

  @Patch(':id/notes/:noteId')
  @HttpCode(204)
  @StaffCan('orders.notes')
  @ApiOperation({ summary: 'Change a note of your own' })
  async changeNote(
    @Param('id') id: string,
    @Param('noteId') noteId: string,
    @Body(new StoreInput(noteSchema)) { text }: Note,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    await this.orders.changeNote(id, noteId, text, staff);
  }

  @Delete(':id/notes/:noteId')
  @HttpCode(204)
  @StaffCan('orders.notes')
  @ApiOperation({ summary: 'Delete a note of your own' })
  async removeNote(
    @Param('id') id: string,
    @Param('noteId') noteId: string,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    await this.orders.changeNote(id, noteId, null, staff);
  }
}
