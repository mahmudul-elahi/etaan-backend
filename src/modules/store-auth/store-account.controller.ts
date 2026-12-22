import { Body, HttpCode, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { LimitBrowsers, LIMITS } from '../../core/store-api/browser-limits.js';
import { StoreController } from '../../core/store-api/store-controller.decorator.js';
import { StoreInput } from '../../core/store-api/store-input.pipe.js';
import {
  Customer,
  CustomerGuard,
  type SignedInCustomer,
} from './customer.guard.js';
import { CustomersService, toStoreUser } from './customers.service.js';
import {
  contactCodeSchema,
  contactSchema,
  profileSchema,
  toIdentifier,
  type Contact,
  type ContactCode,
  type Profile,
} from './store-auth.schemas.js';
import { StoreOtpService } from './store-otp.service.js';

@UseGuards(CustomerGuard)
@StoreController('account', 'Account')
@ApiBearerAuth()
export class StoreAccountController {
  constructor(
    private readonly otp: StoreOtpService,
    private readonly customers: CustomersService,
  ) {}

  @Patch('profile')
  @LimitBrowsers(LIMITS.profile)
  @ApiOperation({ summary: "Change the customer's name" })
  async profile(
    @Customer() { user }: SignedInCustomer,
    @Body(new StoreInput(profileSchema)) body: Profile,
  ) {
    return {
      user: toStoreUser(await this.customers.updateProfile(user.id, body)),
    };
  }

  @Post('contact/send')
  @HttpCode(200)
  @LimitBrowsers(LIMITS.sendCode)
  @ApiOperation({ summary: 'Send a code to a phone or email to add' })
  async sendCode(@Body(new StoreInput(contactSchema)) body: Contact) {
    const identifier = toIdentifier(body);
    await this.customers.assertFree(identifier);
    return this.otp.send(identifier, 'verify');
  }

  @Post('contact/verify')
  @HttpCode(200)
  @LimitBrowsers(LIMITS.checkCode)
  @ApiOperation({ summary: 'Add the phone or email with its code' })
  async verifyCode(
    @Customer() { user }: SignedInCustomer,
    @Body(new StoreInput(contactCodeSchema)) body: ContactCode,
  ) {
    const identifier = toIdentifier(body);
    await this.otp.check(identifier, body.code, 'verify');
    return {
      user: toStoreUser(await this.customers.addContact(user.id, identifier)),
    };
  }
}
