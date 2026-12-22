import {
  Body,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation } from '@nestjs/swagger';
import { z } from 'zod';
import { StoreController } from '../../core/store-api/store-controller.decorator.js';
import { StoreInput } from '../../core/store-api/store-input.pipe.js';
import { PaymentMethod } from '../../generated/prisma/enums.js';
import { addressSchema, type Address } from '../orders/address.js';
import {
  CurrentShopper,
  ShopperGuard,
  type Shopper,
} from '../store-auth/shopper.guard.js';
import { otpCode } from '../store-auth/store-auth.schemas.js';
import { CheckoutService } from './checkout.service.js';

const paymentSchema = z.object({ method: z.enum(PaymentMethod) });
const phoneCodeSchema = z.object({ code: otpCode });

@UseGuards(ShopperGuard)
@StoreController('checkout', 'Checkout')
@ApiBearerAuth()
@ApiHeader({ name: 'x-cart-session', required: false })
export class CheckoutController {
  constructor(private readonly checkout: CheckoutService) {}

  @Post('sessions')
  @HttpCode(200)
  @ApiOperation({ summary: 'Start with what is in the bag, and hold it' })
  start(@CurrentShopper() shopper: Shopper) {
    return this.checkout.start(shopper);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Where the checkout is' })
  view(@CurrentShopper() shopper: Shopper, @Param('id') id: string) {
    return this.checkout.view(shopper, id);
  }

  @Put(':id/address')
  @ApiOperation({ summary: 'Screen 1: who gets it and where' })
  setAddress(
    @CurrentShopper() shopper: Shopper,
    @Param('id') id: string,
    @Body(new StoreInput(addressSchema)) address: Address,
  ) {
    return this.checkout.setAddress(shopper, id, address);
  }

  @Post(':id/phone-code')
  @HttpCode(200)
  @ApiOperation({ summary: "Send a code to the address's phone" })
  sendPhoneCode(@CurrentShopper() shopper: Shopper, @Param('id') id: string) {
    return this.checkout.sendPhoneCode(shopper, id);
  }

  @Post(':id/phone-code/verify')
  @HttpCode(200)
  @ApiOperation({ summary: 'Confirm that phone with its code' })
  verifyPhoneCode(
    @CurrentShopper() shopper: Shopper,
    @Param('id') id: string,
    @Body(new StoreInput(phoneCodeSchema)) { code }: { code: string },
  ) {
    return this.checkout.verifyPhoneCode(shopper, id, code);
  }

  @Put(':id/payment-method')
  @ApiOperation({ summary: 'Screen 2: how to pay' })
  setPaymentMethod(
    @CurrentShopper() shopper: Shopper,
    @Param('id') id: string,
    @Body(new StoreInput(paymentSchema)) { method }: { method: PaymentMethod },
  ) {
    return this.checkout.setPaymentMethod(shopper, id, method);
  }

  @Post(':id/place-order')
  @HttpCode(200)
  @ApiHeader({ name: 'idempotency-key', required: true })
  @ApiOperation({ summary: 'Screen 3: make the order, once' })
  placeOrder(
    @CurrentShopper() shopper: Shopper,
    @Param('id') id: string,
    @Headers('idempotency-key') key: string | undefined,
  ) {
    return this.checkout.placeOrder(shopper, id, key);
  }
}
