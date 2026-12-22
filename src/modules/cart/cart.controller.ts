import {
  Body,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation } from '@nestjs/swagger';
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
  @HttpCode(200)
  @ApiOperation({ summary: 'Add some of a colour and size' })
  add(
    @CurrentShopper() shopper: Shopper,
    @Body(new StoreInput(addItemSchema)) body: AddItem,
  ) {
    return this.cart.add(ownerOf(shopper), body);
  }

  @Patch('items/:lineId')
  @ApiOperation({ summary: 'Change how many' })
  setQty(
    @CurrentShopper() shopper: Shopper,
    @Param('lineId') lineId: string,
    @Body(new StoreInput(setQtySchema)) body: SetQty,
  ) {
    return this.cart.setQty(ownerOf(shopper), lineId, body.qty);
  }

  @Delete('items/:lineId')
  @ApiOperation({ summary: 'Take a line out' })
  remove(@CurrentShopper() shopper: Shopper, @Param('lineId') lineId: string) {
    return this.cart.remove(ownerOf(shopper), lineId);
  }

  @Post('merge')
  @HttpCode(200)
  @ApiOperation({ summary: "After a sign-in: add the device's bag to it" })
  merge(@CurrentShopper() { user, sessionHash }: Shopper) {
    if (!user) throw unauthenticated();
    return this.cart.merge({ user, sessionHash });
  }
}
