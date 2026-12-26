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
  courierCreateSchema,
  courierUpdateSchema,
  explainSchema,
  invoiceListSchema,
  openParcelsSchema,
  parcelListSchema,
  paymentExportSchema,
  paymentListSchema,
  paymentSchema,
  payoutCreateSchema,
  payoutListSchema,
  reversalSchema,
  type CourierCreate,
  type CourierUpdate,
  type Explanation,
  type InvoiceList,
  type ParcelList,
  type PaymentFilters,
  type PaymentInput,
  type PaymentList,
  type PayoutCreate,
  type PayoutList,
  type Reversal,
} from './billing.schemas.js';
import { BillingService } from './billing.service.js';
import { CouriersService } from './couriers.service.js';
import { PayoutsService } from './payouts.service.js';

@StoreController('admin', 'Staff billing')
export class BillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly couriers: CouriersService,
    private readonly payouts: PayoutsService,
  ) {}

  @Post('orders/:id/payments')
  @HttpCode(200)
  @StaffCan('billing.create')
  @Repeatable()
  @ApiOperation({ summary: 'Write down money the shop got for an order' })
  addPayment(
    @Param('id') id: string,
    @Body(new StoreInput(paymentSchema)) body: PaymentInput,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.billing.addPayment(id, body, staff);
  }

  @Post('orders/:id/payments/:paymentId/reverse')
  @HttpCode(200)
  @StaffCan('billing.settle')
  @Repeatable()
  @ApiOperation({ summary: 'Take a payment back with a second one' })
  reverse(
    @Param('id') id: string,
    @Param('paymentId') paymentId: string,
    @Body(new StoreInput(reversalSchema)) body: Reversal,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.billing.reverse(id, paymentId, body, staff);
  }

  @Get('billing/summary')
  @StaffCan('billing.view')
  @ApiOperation({ summary: "Where the shop's money is" })
  summary() {
    return this.billing.summary();
  }

  @Get('payments')
  @StaffCan('billing.view')
  @ApiOperation({ summary: 'Payments, newest first' })
  listPayments(@Query(new StoreInput(paymentListSchema)) query: PaymentList) {
    return this.billing.payments(query);
  }

  @Get('payments/export')
  @StaffCan('billing.export')
  @ApiOperation({ summary: 'The filtered payments, up to 5000' })
  exportPayments(
    @Query(new StoreInput(paymentExportSchema)) query: PaymentFilters,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.billing.exportPayments(query, staff);
  }

  @Get('invoices')
  @StaffCan('billing.view')
  @ApiOperation({ summary: 'Invoices, newest first' })
  invoices(@Query(new StoreInput(invoiceListSchema)) query: InvoiceList) {
    return this.billing.invoices(query);
  }

  @Get('payouts')
  @StaffCan('billing.view')
  @ApiOperation({ summary: 'What couriers paid, newest first' })
  listPayouts(@Query(new StoreInput(payoutListSchema)) query: PayoutList) {
    return this.payouts.list(query);
  }

  @Get('payouts/open-parcels')
  @StaffCan('billing.settle')
  @ApiOperation({ summary: 'Parcels a courier has not paid for' })
  openParcels(
    @Query(new StoreInput(openParcelsSchema)) query: { courier: string },
  ) {
    return this.payouts.openParcels(query.courier);
  }

  @Get('payouts/:id')
  @StaffCan('billing.view')
  @ApiOperation({ summary: 'One payout, with its parcels' })
  payout(@Param('id') id: string) {
    return this.payouts.one(id);
  }

  @Post('payouts')
  @StaffCan('billing.settle')
  @Repeatable()
  @ApiOperation({ summary: 'A courier paid for these parcels' })
  createPayout(
    @Body(new StoreInput(payoutCreateSchema)) body: PayoutCreate,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.payouts.create(body, staff);
  }

  @Post('payouts/:id/explain')
  @HttpCode(200)
  @StaffCan('billing.settle')
  @ApiOperation({ summary: 'Say why the sum was another' })
  explain(
    @Param('id') id: string,
    @Body(new StoreInput(explainSchema)) body: Explanation,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.payouts.explain(id, body, staff);
  }

  @Get('couriers')
  @StaffCan('couriers.view')
  @ApiOperation({ summary: 'Couriers, those in use first' })
  listCouriers() {
    return this.couriers.list();
  }

  @Post('couriers')
  @StaffCan('couriers.create')
  @Repeatable()
  @ApiOperation({ summary: 'Add a courier' })
  createCourier(
    @Body(new StoreInput(courierCreateSchema)) body: CourierCreate,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.couriers.create(body, staff);
  }

  @Patch('couriers/:id')
  @StaffCan('couriers.edit')
  @ApiOperation({ summary: 'Save a courier' })
  updateCourier(
    @Param('id') id: string,
    @Body(new StoreInput(courierUpdateSchema)) body: CourierUpdate,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.couriers.update(id, body, staff);
  }

  @Get('parcels')
  @StaffCan('couriers.view')
  @ApiOperation({ summary: 'Parcels on their way' })
  parcels(@Query(new StoreInput(parcelListSchema)) query: ParcelList) {
    return this.couriers.parcels(query);
  }
}
