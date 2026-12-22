import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { ContentModule } from '../content/content.module.js';
import { StaffModule } from '../staff/staff.module.js';
import { StoreAuthModule } from '../store-auth/store-auth.module.js';
import { StorefrontCacheModule } from '../storefront-cache/storefront-cache.module.js';
import { AdminOrdersController } from './admin-orders.controller.js';
import { AdminOrdersService } from './admin-orders.service.js';
import {
  ORDER_MESSAGES_QUEUE,
  OrderMessagesService,
} from './order-messages.service.js';
import { OrderStatsService } from './order-stats.service.js';
import { OrdersController } from './orders.controller.js';
import { OrdersService } from './orders.service.js';

/**
 * Orders: /store/orders for customers, /store/admin/orders for staff, and the messages about them.
 * CheckoutModule makes them; OrdersWorkerModule sends the messages.
 */
@Module({
  imports: [
    BullModule.registerQueue({ name: ORDER_MESSAGES_QUEUE }),
    CatalogModule,
    ContentModule,
    StaffModule,
    StoreAuthModule,
    StorefrontCacheModule,
  ],
  controllers: [OrdersController, AdminOrdersController],
  providers: [
    OrdersService,
    AdminOrdersService,
    OrderMessagesService,
    OrderStatsService,
  ],
  exports: [
    OrdersService,
    AdminOrdersService,
    OrderMessagesService,
    OrderStatsService,
  ],
})
export class OrdersModule {}
