import { Module } from '@nestjs/common';
import { OrdersModule } from '../orders/orders.module.js';
import { StaffModule } from '../staff/staff.module.js';
import { BillingController } from './billing.controller.js';
import { BillingService } from './billing.service.js';
import { CouriersService } from './couriers.service.js';
import { PayoutsService } from './payouts.service.js';

/**
 * Payments, invoices, couriers, parcels and payouts under /api/admin. Staff write down money that
 * was paid; nothing here moves any. payments.ts and invoices.ts are used by orders too.
 */
@Module({
  imports: [OrdersModule, StaffModule],
  controllers: [BillingController],
  providers: [BillingService, CouriersService, PayoutsService],
})
export class BillingModule {}
