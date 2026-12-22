import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Queue } from 'bullmq';
import type { Env } from '../../core/config/env.validation.js';
import {
  MAX_TAGS_PER_CALL,
  REFRESH_TAGS_JOB,
  STOREFRONT_CACHE_QUEUE,
  type RefreshTagsJob,
} from './storefront-cache.js';

/**
 * Tells the storefront which cached pages are out of date. The storefront also does this itself
 * after a change made in its console; this covers the times it doesn't hear the answer. Does
 * nothing without STOREFRONT_URL and REVALIDATE_SECRET.
 */
@Injectable()
export class StorefrontCacheService {
  private readonly logger = new Logger(StorefrontCacheService.name);
  private readonly enabled: boolean;

  constructor(
    @InjectQueue(STOREFRONT_CACHE_QUEUE)
    private readonly queue: Queue<RefreshTagsJob>,
    config: ConfigService<Env, true>,
  ) {
    this.enabled = Boolean(
      config.get('STOREFRONT_URL', { infer: true }) &&
      config.get('REVALIDATE_SECRET', { infer: true }),
    );
  }

  /** Never fails: the change it follows is already saved. */
  async refresh(tags: string[]): Promise<void> {
    if (!this.enabled) return;
    const unique = [...new Set(tags)];
    try {
      for (let at = 0; at < unique.length; at += MAX_TAGS_PER_CALL)
        await this.queue.add(
          REFRESH_TAGS_JOB,
          { tags: unique.slice(at, at + MAX_TAGS_PER_CALL) },
          {
            attempts: 6,
            backoff: { type: 'exponential', delay: 2_000 },
            removeOnComplete: true,
            removeOnFail: { age: 24 * 3_600 },
          },
        );
    } catch (error) {
      this.logger.error(
        `Could not queue a storefront cache refresh: ${(error as Error).message}`,
      );
    }
  }
}
