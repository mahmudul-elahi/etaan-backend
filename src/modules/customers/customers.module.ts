import { Module } from '@nestjs/common';
import { StaffModule } from '../staff/staff.module.js';
import { CustomerPrivacyService } from './customer-privacy.service.js';
import { CustomersAdminService } from './customers-admin.service.js';
import { CustomersController } from './customers.controller.js';

/**
 * /api/admin/customers: who ordered, by phone number. Orders make them (customer-records.ts);
 * the accounts of the storefront are in store-auth.
 */
@Module({
  imports: [StaffModule],
  controllers: [CustomersController],
  providers: [CustomersAdminService, CustomerPrivacyService],
})
export class CustomersModule {}
