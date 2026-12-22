import {
  Body,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation } from '@nestjs/swagger';
import { LimitBrowsers, LIMITS } from '../../core/store-api/browser-limits.js';
import { StoreController } from '../../core/store-api/store-controller.decorator.js';
import { unauthenticated } from '../../core/store-api/store-error.js';
import { StoreInput } from '../../core/store-api/store-input.pipe.js';
import {
  Customer,
  CustomerGuard,
  type SignedInCustomer,
} from '../store-auth/customer.guard.js';
import {
  CurrentShopper,
  ShopperGuard,
  type Shopper,
} from '../store-auth/shopper.guard.js';
import {
  claimSchema,
  myOrdersSchema,
  trackSchema,
  type Claim,
  type Track,
} from './order.schemas.js';
import { OrdersService } from './orders.service.js';

@StoreController('orders', 'Orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get()
  @UseGuards(CustomerGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "The customer's orders, newest first" })
  mine(
    @Customer() { user }: SignedInCustomer,
    @Query(new StoreInput(myOrdersSchema)) { page }: { page: number },
  ) {
    return this.orders.mine(user, page);
  }

  @Post('track')
  @LimitBrowsers(LIMITS.trackOrder)
  @HttpCode(200)
  @ApiOperation({ summary: 'Where a parcel is, by order number and phone' })
  track(@Body(new StoreInput(trackSchema)) body: Track) {
    return this.orders.track(body);
  }

  @Post('claim')
  @LimitBrowsers(LIMITS.claimOrder)
  @HttpCode(200)
  @UseGuards(ShopperGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'After a sign-in: take over own guest orders' })
  claim(
    @CurrentShopper() { user, sessionHash }: Shopper,
    @Body(new StoreInput(claimSchema)) body: Claim,
  ) {
    if (!user) throw unauthenticated();
    return this.orders.claim({ user, sessionHash }, body);
  }

  @Get(':id')
  @UseGuards(ShopperGuard)
  @ApiBearerAuth()
  @ApiHeader({ name: 'x-cart-session', required: false })
  @ApiOperation({ summary: 'One order, for its customer or its device' })
  one(@CurrentShopper() shopper: Shopper, @Param('id') id: string) {
    return this.orders.one(shopper, id);
  }
}
