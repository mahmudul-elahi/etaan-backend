import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis, type RedisOptions } from 'ioredis';
import type { Env } from '../config/env.validation.js';

// Lua scripts keep these operations atomic.
const CONSUME_SCRIPT = `
local value = redis.call('GET', KEYS[1])
if value then redis.call('DEL', KEYS[1]) end
return value`;

const INCREMENT_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
return count`;

const DECREMENT_SCRIPT = `
if redis.call('EXISTS', KEYS[1]) == 1 then return redis.call('DECR', KEYS[1]) end
return 0`;

/** How to reach Redis, for ioredis and BullMQ. */
export const redisConnection = (config: ConfigService<Env, true>) => ({
  host: config.get('REDIS_HOST', { infer: true }),
  port: config.get('REDIS_PORT', { infer: true }),
  password: config.get('REDIS_PASSWORD', { infer: true }),
});

/**
 * Direct Redis access for state that needs atomic operations: counters, one-time tokens,
 * rate limits, locks. Every key gets REDIS_KEY_PREFIX.
 *
 * For read-through caching of query results prefer `CACHE_MANAGER` from `@nestjs/cache-manager`.
 */
@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  readonly client: Redis;

  constructor(config: ConfigService<Env, true>) {
    const options: RedisOptions = {
      ...redisConnection(config),
      keyPrefix: config.get('REDIS_KEY_PREFIX', { infer: true }),
      maxRetriesPerRequest: 3,
    };
    this.client = new Redis(options);
    this.client.on('error', (error: Error) =>
      this.logger.error(`Redis connection error: ${error.message}`),
    );
  }

  async onModuleDestroy() {
    await this.client.quit().catch(() => undefined);
  }

  get(key: string): Promise<string | null> {
    return this.client.get(key);
  }

  async getJson<T>(key: string): Promise<T | null> {
    const raw = await this.client.get(key);
    if (raw === null) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  async set(key: string, value: string, ttlMs: number): Promise<void> {
    await this.client.set(key, value, 'PX', ttlMs);
  }

  setJson(key: string, value: unknown, ttlMs: number): Promise<void> {
    return this.set(key, JSON.stringify(value), ttlMs);
  }

  /** Sets the key only if it does not exist. True when it was set. */
  async setIfAbsent(
    key: string,
    value: string,
    ttlMs: number,
  ): Promise<boolean> {
    return (await this.client.set(key, value, 'PX', ttlMs, 'NX')) === 'OK';
  }

  /** Reads and deletes a key in one step (single-use tokens). */
  async consume(key: string): Promise<string | null> {
    return (await this.client.eval(CONSUME_SCRIPT, 1, key)) as string | null;
  }

  /** Increments a counter, starting its lifetime on the first increment. */
  async increment(key: string, ttlMs: number): Promise<number> {
    return (await this.client.eval(INCREMENT_SCRIPT, 1, key, ttlMs)) as number;
  }

  /** Takes back one increment. A counter that ended meanwhile stays gone. */
  async decrement(key: string): Promise<number> {
    return (await this.client.eval(DECREMENT_SCRIPT, 1, key)) as number;
  }

  async del(...keys: string[]): Promise<void> {
    if (keys.length > 0) await this.client.del(...keys);
  }

  async ping(): Promise<boolean> {
    try {
      return (await this.client.ping()) === 'PONG';
    } catch {
      return false;
    }
  }
}
