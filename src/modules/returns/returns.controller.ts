import { Body, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { versionSchema } from '../../core/store-api/fields.js';
import { Repeatable } from '../../core/store-api/repeatable.decorator.js';
import { StoreController } from '../../core/store-api/store-controller.decorator.js';
import { StoreInput } from '../../core/store-api/store-input.pipe.js';
import {
  CurrentStaff,
  StaffCan,
  type SignedInStaff,
} from '../staff/staff.guard.js';
import {
  decisionSchema,
  receiveSchema,
  refundPaidSchema,
  refundSchema,
  returnCancelSchema,
  returnCreateSchema,
  returnListSchema,
  type Decision,
  type Receive,
  type RefundInput,
  type RefundPaid,
  type ReturnCancel,
  type ReturnCreate,
  type ReturnList,
} from './return.schemas.js';
import { ReturnsService } from './returns.service.js';

@StoreController('admin', 'Staff returns')
export class ReturnsController {
  constructor(private readonly returns: ReturnsService) {}

  @Get('returns')
  @StaffCan('returns.view')
  @ApiOperation({ summary: 'Returns and exchanges, newest first' })
  list(@Query(new StoreInput(returnListSchema)) query: ReturnList) {
    return this.returns.list(query);
  }

  @Get('returns/:id')
  @StaffCan('returns.view')
  @ApiOperation({ summary: 'One return' })
  one(@Param('id') id: string) {
    return this.returns.one(id);
  }

  @Get('orders/:id/returnable')
  @StaffCan('returns.view')
  @ApiOperation({
    summary: 'What of an order may still come back, and until when',
  })
  returnable(@Param('id') id: string) {
    return this.returns.returnable(id);
  }

  @Post('returns')
  @StaffCan('returns.edit')
  @Repeatable()
  @ApiOperation({ summary: 'Open a return or an exchange' })
  create(
    @Body(new StoreInput(returnCreateSchema)) body: ReturnCreate,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.returns.create(body, staff);
  }

  @Post('returns/:id/receive')
  @HttpCode(200)
  @StaffCan('returns.edit')
  @ApiOperation({
    summary: 'The parcel is back; which pieces can be sold again',
  })
  receive(
    @Param('id') id: string,
    @Body(new StoreInput(receiveSchema)) body: Receive,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.returns.receive(id, body, staff);
  }

  @Post('returns/:id/cancel')
  @HttpCode(200)
  @StaffCan('returns.edit')
  @ApiOperation({ summary: 'Close a case before the parcel came' })
  cancel(
    @Param('id') id: string,
    @Body(new StoreInput(returnCancelSchema)) body: ReturnCancel,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.returns.cancel(id, body, staff);
  }

  @Post('returns/:id/refund')
  @HttpCode(200)
  @StaffCan('returns.edit')
  @Repeatable()
  @ApiOperation({ summary: 'Ask for a refund' })
  refund(
    @Param('id') id: string,
    @Body(new StoreInput(refundSchema)) body: RefundInput,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.returns.refund(id, body, staff);
  }

  @Post('returns/:id/refund/decision')
  @HttpCode(200)
  @StaffCan('returns.approve')
  @ApiOperation({ summary: 'Allow or refuse a refund' })
  decide(
    @Param('id') id: string,
    @Body(new StoreInput(decisionSchema)) body: Decision,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.returns.decide(id, body, staff);
  }

  @Post('returns/:id/refund/paid')
  @HttpCode(200)
  @StaffCan('returns.edit')
  @Repeatable()
  @ApiOperation({ summary: 'Write down that the money was sent' })
  paid(
    @Param('id') id: string,
    @Body(new StoreInput(refundPaidSchema)) body: RefundPaid,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.returns.paid(id, body, staff);
  }

  @Post('returns/:id/exchange')
  @HttpCode(200)
  @StaffCan('returns.edit')
  @Repeatable()
  @ApiOperation({ summary: 'Make the order with what they get instead' })
  exchange(
    @Param('id') id: string,
    @Body(new StoreInput(versionSchema)) { version }: { version: number },
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.returns.exchange(id, version, staff);
  }
}
