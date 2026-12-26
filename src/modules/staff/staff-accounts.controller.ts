import {
  Body,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import type { Request } from 'express';
import { LimitBrowsers, LIMITS } from '../../core/store-api/browser-limits.js';
import { Repeatable } from '../../core/store-api/repeatable.decorator.js';
import { StoreController } from '../../core/store-api/store-controller.decorator.js';
import { StoreInput } from '../../core/store-api/store-input.pipe.js';
import { StaffAccountsService } from './staff-accounts.service.js';
import {
  CurrentStaff,
  requestOrigin,
  StaffCan,
  type SignedInStaff,
} from './staff.guard.js';
import {
  acceptInviteSchema,
  staffCreateSchema,
  staffUpdateSchema,
  type AcceptInvite,
  type StaffCreate,
  type StaffUpdate,
} from './staff.schemas.js';

@StoreController('admin', 'Staff accounts')
export class StaffAccountsController {
  constructor(private readonly accounts: StaffAccountsService) {}

  @Get('staff')
  @StaffCan('staff.view')
  @ApiOperation({ summary: 'Everyone with an account' })
  list() {
    return this.accounts.list();
  }

  @Post('staff')
  @StaffCan('staff.create')
  @Repeatable()
  @ApiOperation({ summary: 'Invite someone by email' })
  create(
    @Body(new StoreInput(staffCreateSchema)) body: StaffCreate,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.accounts.create(body, staff);
  }

  @Patch('staff/:id')
  @StaffCan('staff.edit')
  @ApiOperation({ summary: 'Name, role and whether they may sign in' })
  update(
    @Param('id') id: string,
    @Body(new StoreInput(staffUpdateSchema)) body: StaffUpdate,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.accounts.update(id, body, staff);
  }

  @Delete('staff/:id')
  @HttpCode(204)
  @StaffCan('staff.delete')
  @ApiOperation({ summary: 'Delete an account nobody ever used' })
  async remove(@Param('id') id: string, @CurrentStaff() staff: SignedInStaff) {
    await this.accounts.remove(id, staff);
  }

  @Post('staff/:id/invite')
  @HttpCode(204)
  @StaffCan('staff.edit')
  @ApiOperation({ summary: 'Send a new invitation' })
  async invite(@Param('id') id: string, @CurrentStaff() staff: SignedInStaff) {
    await this.accounts.invite(id, staff);
  }

  @Post('staff/:id/reset-two-step')
  @HttpCode(204)
  @StaffCan('staff.edit')
  @ApiOperation({ summary: 'Their authenticator app stops working' })
  async resetTwoStep(
    @Param('id') id: string,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    await this.accounts.resetTwoStep(id, staff);
  }

  @Post('auth/accept-invite')
  @HttpCode(204)
  @LimitBrowsers(LIMITS.acceptInvite)
  @ApiOperation({ summary: 'Choose a password with the link of the email' })
  async acceptInvite(
    @Body(new StoreInput(acceptInviteSchema)) body: AcceptInvite,
    @Req() request: Request,
  ) {
    await this.accounts.acceptInvite(body, requestOrigin(request));
  }
}
