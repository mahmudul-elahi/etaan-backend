import { Body, Get, Param, Patch, Post } from '@nestjs/common';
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
  messageCreateSchema,
  MessagesService,
  messageUpdateSchema,
  type MessageCreate,
  type MessageUpdate,
} from './messages.service.js';

@StoreController('admin/messages', 'Staff messages')
export class MessagesController {
  constructor(private readonly messages: MessagesService) {}

  @Get()
  @StaffCan('orders.view', 'settings.view')
  @ApiOperation({ summary: 'Message templates' })
  list() {
    return this.messages.list();
  }

  @Post()
  @StaffCan('settings.edit')
  @Repeatable()
  @ApiOperation({ summary: 'Add a message template' })
  create(
    @Body(new StoreInput(messageCreateSchema)) body: MessageCreate,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.messages.create(body, staff);
  }

  @Patch(':id')
  @StaffCan('settings.edit')
  @ApiOperation({ summary: 'Save a message template' })
  update(
    @Param('id') id: string,
    @Body(new StoreInput(messageUpdateSchema)) body: MessageUpdate,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.messages.update(id, body, staff);
  }
}
