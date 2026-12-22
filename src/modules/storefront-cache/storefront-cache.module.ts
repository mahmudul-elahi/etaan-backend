import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { STOREFRONT_CACHE_QUEUE } from './storefront-cache.js';
import { StorefrontCacheService } from './storefront-cache.service.js';

@Module({
  imports: [BullModule.registerQueue({ name: STOREFRONT_CACHE_QUEUE })],
  providers: [StorefrontCacheService],
  exports: [StorefrontCacheService],
})
export class StorefrontCacheModule {}
