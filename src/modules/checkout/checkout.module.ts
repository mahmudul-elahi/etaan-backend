import { Module } from '@nestjs/common';
import { CartModule } from '../cart/cart.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { ContentModule } from '../content/content.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { StoreAuthModule } from '../store-auth/store-auth.module.js';
import { StorefrontCacheModule } from '../storefront-cache/storefront-cache.module.js';
import { CheckoutController } from './checkout.controller.js';
import { CheckoutService } from './checkout.service.js';

/** From a bag to an order: /store/checkout. */
@Module({
  imports: [
    CartModule,
    CatalogModule,
    ContentModule,
    OrdersModule,
    StoreAuthModule,
    StorefrontCacheModule,
  ],
  controllers: [CheckoutController],
  providers: [CheckoutService],
})
export class CheckoutModule {}
