import { Global, Module } from '@nestjs/common';
import { RedisIdempotencyStore } from './redis-idempotency.store.js';
import { RedisLockStore } from './redis-lock.store.js';
import { RedisService } from './redis.service.js';
import { RedisThrottlerStorage } from './redis-throttler.storage.js';

/**
 * The app's Redis connection. Global because it is infrastructure every feature may need,
 * like the database. The lock and idempotency stores register themselves with LocksModule's
 * and IdempotencyModule's storage when constructed.
 */
@Global()
@Module({
  providers: [
    RedisService,
    RedisThrottlerStorage,
    RedisLockStore,
    RedisIdempotencyStore,
  ],
  exports: [RedisService, RedisThrottlerStorage],
})
export class RedisModule {}
