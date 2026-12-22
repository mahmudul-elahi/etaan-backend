import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { STOREFRONT_CACHE_QUEUE } from './storefront-cache.js';
import { StorefrontCacheProcessor } from './storefront-cache.processor.js';

/** Calls the storefront's POST /api/revalidate, with retries. */
@Module({
  imports: [BullModule.registerQueue({ name: STOREFRONT_CACHE_QUEUE })],
  providers: [StorefrontCacheProcessor],
})
export class StorefrontCacheWorkerModule {}
