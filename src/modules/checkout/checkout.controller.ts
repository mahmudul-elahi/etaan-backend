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
import { env } from '../../core/config/env.validation.js';
import { LimitBrowsers, LIMITS } from '../../core/store-api/browser-limits.js';
import { FromBrowser, type Browser } from '../../core/store-api/browser.js';
import { StoreController } from '../../core/store-api/store-controller.decorator.js';
import { conflict } from '../../core/store-api/store-error.js';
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

type Session = Awaited<ReturnType<CheckoutService['view']>>;

/** A page of the checkout only has to know where to go next: names and addresses stay here. */
const answerTo = (browser: Browser | null, session: Session) => {
  const { id, step, orderId } = session;
  return browser ? { id, step, orderId } : session;
};

/** 409, not 503: the page must not take it for a lost connection and try again. */
const assertOrdersOpen = () => {
  if (!env().ORDERS_OPEN)
    throw conflict('ORDERS_PAUSED', 'The shop is not taking orders now.');
};

@UseGuards(ShopperGuard)
@StoreController('checkout', 'Checkout')
@ApiBearerAuth()
@ApiHeader({ name: 'x-cart-session', required: false })
export class CheckoutController {
  constructor(private readonly checkout: CheckoutService) {}

  @Post('sessions')
  @HttpCode(200)
  @LimitBrowsers(LIMITS.startCheckout)
  @ApiOperation({ summary: 'Start with what is in the bag, and hold it' })
  async start(
    @CurrentShopper() shopper: Shopper,
    @FromBrowser() browser: Browser | null,
  ) {
    assertOrdersOpen();
    const session = await this.checkout.start(shopper);
    browser?.keepCart();
    return answerTo(browser, session);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Where the checkout is' })
  async view(
    @CurrentShopper() shopper: Shopper,
    @Param('id') id: string,
    @FromBrowser() browser: Browser | null,
  ) {
    return answerTo(browser, await this.checkout.view(shopper, id));
  }

  @Put(':id/address')
  @LimitBrowsers(LIMITS.checkout)
  @ApiOperation({ summary: 'Screen 1: who gets it and where' })
  async setAddress(
    @CurrentShopper() shopper: Shopper,
    @Param('id') id: string,
    @Body(new StoreInput(addressSchema)) address: Address,
    @FromBrowser() browser: Browser | null,
  ) {
    return answerTo(
      browser,
      await this.checkout.setAddress(shopper, id, address),
    );
  }

  @Post(':id/phone-code')
  @LimitBrowsers([...LIMITS.checkout, ...LIMITS.sendCheckoutCode])
  @HttpCode(200)
  @ApiOperation({ summary: "Send a code to the address's phone" })
  sendPhoneCode(@CurrentShopper() shopper: Shopper, @Param('id') id: string) {
    return this.checkout.sendPhoneCode(shopper, id);
  }

  @Post(':id/phone-code/verify')
  @LimitBrowsers(LIMITS.checkout)
  @HttpCode(200)
  @ApiOperation({ summary: 'Confirm that phone with its code' })
  async verifyPhoneCode(
    @CurrentShopper() shopper: Shopper,
    @Param('id') id: string,
    @Body(new StoreInput(phoneCodeSchema)) { code }: { code: string },
    @FromBrowser() browser: Browser | null,
  ) {
    return answerTo(
      browser,
      await this.checkout.verifyPhoneCode(shopper, id, code),
    );
  }

  @Put(':id/payment-method')
  @LimitBrowsers(LIMITS.checkout)
  @ApiOperation({ summary: 'Screen 2: how to pay' })
  async setPaymentMethod(
    @CurrentShopper() shopper: Shopper,
    @Param('id') id: string,
    @Body(new StoreInput(paymentSchema)) { method }: { method: PaymentMethod },
    @FromBrowser() browser: Browser | null,
  ) {
    return answerTo(
      browser,
      await this.checkout.setPaymentMethod(shopper, id, method),
    );
  }

  @Post(':id/place-order')
  @LimitBrowsers(LIMITS.placeOrder)
  @HttpCode(200)
  @ApiHeader({ name: 'idempotency-key', required: true })
  @ApiOperation({ summary: 'Screen 3: make the order, once' })
  placeOrder(
    @CurrentShopper() shopper: Shopper,
    @Param('id') id: string,
    @Headers('idempotency-key') key: string | undefined,
  ) {
    assertOrdersOpen();
    return this.checkout.placeOrder(shopper, id, key);
  }
}
