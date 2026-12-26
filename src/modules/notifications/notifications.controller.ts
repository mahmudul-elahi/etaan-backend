import { Body, Get, HttpCode, Post } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { z } from 'zod';
import { moment } from '../../core/store-api/fields.js';
import { StoreController } from '../../core/store-api/store-controller.decorator.js';
import { StoreInput } from '../../core/store-api/store-input.pipe.js';
import {
  CurrentStaff,
  StaffCan,
  type SignedInStaff,
} from '../staff/staff.guard.js';
import { NotificationsService } from './notifications.service.js';

const readSchema = z.object({ upTo: moment });

@StoreController('admin/notifications', 'Staff notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @StaffCan()
  @ApiOperation({ summary: 'The newest 20 for this person' })
  newest(@CurrentStaff() staff: SignedInStaff) {
    return this.notifications.newest(staff);
  }

  @Post('read')
  @HttpCode(200)
  @StaffCan()
  @ApiOperation({ summary: 'Everything up to this moment is read' })
  read(
    @Body(new StoreInput(readSchema)) { upTo }: z.output<typeof readSchema>,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.notifications.read(staff, upTo);
  }
}
