import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Job } from 'bullmq';
import type { Env } from '../../core/config/env.validation.js';
import {
  signedHeaders,
  STOREFRONT_CACHE_QUEUE,
  type RefreshTagsJob,
} from './storefront-cache.js';

const TIMEOUT = 10_000;

@Processor(STOREFRONT_CACHE_QUEUE, {
  // The storefront allows 60 calls a minute.
  limiter: { max: 50, duration: 60_000 },
})
export class StorefrontCacheProcessor extends WorkerHost {
  private readonly logger = new Logger(StorefrontCacheProcessor.name);
  private readonly url: string | undefined;
  private readonly secret: string | undefined;

  constructor(config: ConfigService<Env, true>) {
    super();
    this.url = config.get('STOREFRONT_URL', { infer: true });
    this.secret = config.get('REVALIDATE_SECRET', { infer: true });
  }

  async process(job: Job<RefreshTagsJob>): Promise<void> {
    if (!this.url || !this.secret) return;
    const body = JSON.stringify({ tags: job.data.tags });
    const response = await fetch(new URL('/api/revalidate', this.url), {
      method: 'POST',
      headers: signedHeaders(this.secret, body, Date.now()),
      body,
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (!response.ok)
      throw new Error(`The storefront answered ${response.status}`);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error) {
    // Being tried again is normal while the storefront restarts; giving up is not.
    if (job && job.attemptsMade < (job.opts.attempts ?? 1)) return;
    this.logger.error(
      `Gave up refreshing the storefront's cache: ${error.message}`,
    );
  }
}
