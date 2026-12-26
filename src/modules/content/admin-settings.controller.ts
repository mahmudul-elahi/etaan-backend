import { Body, Get, Patch } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { StoreController } from '../../core/store-api/store-controller.decorator.js';
import { StoreInput } from '../../core/store-api/store-input.pipe.js';
import {
  CurrentStaff,
  StaffCan,
  type SignedInStaff,
} from '../staff/staff.guard.js';
import { AdminSettingsService } from './admin-settings.service.js';
import {
  deliverySettingsSchema,
  invoiceSettingsSchema,
  storeSettingsSchema,
  type DeliverySettings,
  type InvoiceSettings,
  type StoreSettings,
} from './settings.schemas.js';

@StoreController('', 'Settings')
export class AdminSettingsController {
  constructor(private readonly settings: AdminSettingsService) {}

  @Get('content/store')
  @ApiOperation({ summary: "The shop's name, contact and social links" })
  store() {
    return this.settings.publicStore();
  }

  @Get('admin/settings')
  @StaffCan('settings.view')
  @ApiOperation({ summary: 'Store, delivery and invoice settings' })
  all() {
    return this.settings.all();
  }

  @Patch('admin/settings/store')
  @StaffCan('settings.edit')
  @ApiOperation({ summary: 'Save who the shop is' })
  saveStore(
    @Body(new StoreInput(storeSettingsSchema)) body: StoreSettings,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.settings.saveStore(body, staff);
  }

  @Patch('admin/settings/delivery')
  @StaffCan('settings.edit')
  @ApiOperation({ summary: 'Save delivery fees, days and limits' })
  saveDelivery(
    @Body(new StoreInput(deliverySettingsSchema)) body: DeliverySettings,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.settings.saveDelivery(body, staff);
  }

  @Patch('admin/settings/invoice')
  @StaffCan('settings.edit')
  @ApiOperation({ summary: 'Save the VAT number and rate of new invoices' })
  saveInvoice(
    @Body(new StoreInput(invoiceSettingsSchema)) body: InvoiceSettings,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.settings.saveInvoice(body, staff);
  }
}
