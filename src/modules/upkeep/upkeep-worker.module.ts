import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { CatalogAdminModule } from '../catalog-admin/catalog-admin.module.js';
import { CheckoutModule } from '../checkout/checkout.module.js';
import { ExpensesModule } from '../expenses/expenses.module.js';
import { ItemsModule } from '../items/items.module.js';
import { MediaModule } from '../media/media.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { VideosModule } from '../videos/videos.module.js';
import { UPKEEP_QUEUE, UpkeepProcessor } from './upkeep.processor.js';
import { UpkeepService } from './upkeep.service.js';

/** The shop's scheduled tasks. Loaded only where workers run (WorkersModule). */
@Module({
  imports: [
    BullModule.registerQueue({ name: UPKEEP_QUEUE }),
    CatalogAdminModule,
    CheckoutModule,
    ExpensesModule,
    ItemsModule,
    MediaModule,
    NotificationsModule,
    OrdersModule,
    TasksModule,
    VideosModule,
  ],
  providers: [UpkeepService, UpkeepProcessor],
})
export class UpkeepWorkerModule {}
