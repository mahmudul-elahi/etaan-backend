import { Module } from '@nestjs/common';
import { CartModule } from '../cart/cart.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { ContentModule } from '../content/content.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { StaffModule } from '../staff/staff.module.js';
import { StoreAuthModule } from '../store-auth/store-auth.module.js';
import { CheckoutController } from './checkout.controller.js';
import { CheckoutService } from './checkout.service.js';
import { UnfinishedController } from './unfinished.controller.js';
import { UnfinishedService } from './unfinished.service.js';

/** From a bag to an order: /api/checkout; and those who stopped on the way, for staff. */
@Module({
  imports: [
    CartModule,
    CatalogModule,
    ContentModule,
    OrdersModule,
    StaffModule,
    StoreAuthModule,
  ],
  controllers: [CheckoutController, UnfinishedController],
  providers: [CheckoutService, UnfinishedService],
  exports: [UnfinishedService],
})
export class CheckoutModule {}
