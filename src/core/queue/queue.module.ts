import { BullModule } from '@nestjs/bullmq';
import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.validation.js';
import { redisConnection } from '../redis/redis.service.js';

/**
 * BullMQ on the app's Redis. A feature registers its queue with
 * `BullModule.registerQueue({ name })` and adds jobs; the processor that runs them goes in a
 * `<feature>-worker.module.ts` imported by WorkersModule, so it runs only where workers do.
 */
@Global()
@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        connection: redisConnection(config),
        prefix: `${config.get('REDIS_KEY_PREFIX', { infer: true })}bull`,
      }),
    }),
  ],
})
export class QueueModule {}
