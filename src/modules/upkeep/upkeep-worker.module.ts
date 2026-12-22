import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { MediaModule } from '../media/media.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { StorefrontCacheModule } from '../storefront-cache/storefront-cache.module.js';
import { UPKEEP_QUEUE, UpkeepProcessor } from './upkeep.processor.js';
import { UpkeepService } from './upkeep.service.js';

/** The shop's scheduled tasks. Loaded only where workers run (WorkersModule). */
@Module({
  imports: [
    BullModule.registerQueue({ name: UPKEEP_QUEUE }),
    MediaModule,
    OrdersModule,
    StorefrontCacheModule,
  ],
  providers: [UpkeepService, UpkeepProcessor],
})
export class UpkeepWorkerModule {}
