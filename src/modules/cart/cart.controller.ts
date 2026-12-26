import {
  Body,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation } from '@nestjs/swagger';
import type { Request } from 'express';
import { clientIp } from '../../core/store-api/client-ip.js';
import { LimitBrowsers, LIMITS } from '../../core/store-api/browser-limits.js';
import { FromBrowser, type Browser } from '../../core/store-api/browser.js';
import { StoreController } from '../../core/store-api/store-controller.decorator.js';
import { unauthenticated } from '../../core/store-api/store-error.js';
import { StoreInput } from '../../core/store-api/store-input.pipe.js';
import {
  CurrentShopper,
  ownerOf,
  ShopperGuard,
  type Shopper,
} from '../store-auth/shopper.guard.js';
import {
  addItemSchema,
  codeSchema,
  setQtySchema,
  type AddItem,
  type SetQty,
} from './cart.schemas.js';
import { CartService } from './cart.service.js';

@UseGuards(ShopperGuard)
@StoreController('cart', 'Bag')
@ApiBearerAuth()
@ApiHeader({ name: 'x-cart-session', required: false })
export class CartController {
  constructor(private readonly cart: CartService) {}

  @Get()
  @ApiOperation({ summary: "The customer's bag, or the device's" })
  view(@CurrentShopper() shopper: Shopper) {
    return this.cart.view(ownerOf(shopper));
  }

  @Get('count')
  @ApiOperation({ summary: 'How many pieces are in it' })
  count(@CurrentShopper() shopper: Shopper) {
    return this.cart.count(ownerOf(shopper));
  }

  @Post('items')
  @LimitBrowsers(LIMITS.cart)
  @HttpCode(200)
  @ApiOperation({ summary: 'Add some of a colour and size' })
  async add(
    @CurrentShopper() shopper: Shopper,
    @Body(new StoreInput(addItemSchema)) body: AddItem,
    @FromBrowser() browser: Browser | null,
  ) {
    const cart = await this.cart.add(ownerOf(shopper), body);
    browser?.keepCart();
    return cart;
  }

  @Patch('items/:lineId')
  @LimitBrowsers(LIMITS.cart)
  @ApiOperation({ summary: 'Change how many' })
  async setQty(
    @CurrentShopper() shopper: Shopper,
    @Param('lineId') lineId: string,
    @Body(new StoreInput(setQtySchema)) body: SetQty,
    @FromBrowser() browser: Browser | null,
  ) {
    const cart = await this.cart.setQty(ownerOf(shopper), lineId, body.qty);
    browser?.keepCart();
    return cart;
  }

  @Delete('items/:lineId')
  @LimitBrowsers(LIMITS.cart)
  @ApiOperation({ summary: 'Take a line out' })
  async remove(
    @CurrentShopper() shopper: Shopper,
    @Param('lineId') lineId: string,
    @FromBrowser() browser: Browser | null,
  ) {
    const cart = await this.cart.remove(ownerOf(shopper), lineId);
    browser?.keepCart();
    return cart;
  }

  @Put('discount')
  @LimitBrowsers(LIMITS.cart)
  @ApiOperation({ summary: 'Use a discount code' })
  async setDiscount(
    @CurrentShopper() shopper: Shopper,
    @Body(new StoreInput(codeSchema)) { code }: { code: string },
    @Req() request: Request,
    @FromBrowser() browser: Browser | null,
  ) {
    const cart = await this.cart.setDiscount(
      ownerOf(shopper),
      code,
      clientIp(request),
    );
    browser?.keepCart();
    return cart;
  }

  @Delete('discount')
  @LimitBrowsers(LIMITS.cart)
  @ApiOperation({ summary: 'Go without the code' })
  removeDiscount(@CurrentShopper() shopper: Shopper) {
    return this.cart.removeDiscount(ownerOf(shopper));
  }

  @Post('merge')
  @LimitBrowsers(LIMITS.cart)
  @HttpCode(200)
  @ApiOperation({ summary: "After a sign-in: add the device's bag to it" })
  async merge(
    @CurrentShopper() { user, sessionHash }: Shopper,
    @FromBrowser() browser: Browser | null,
  ) {
    if (!user) throw unauthenticated();
    const cart = await this.cart.merge({ user, sessionHash });
    browser?.keepCart();
    return cart;
  }
}
