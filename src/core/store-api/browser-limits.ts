import { createHash } from 'node:crypto';
import {
  applyDecorators,
  Injectable,
  Logger,
  SetMetadata,
  UseGuards,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { RedisService } from '../redis/redis.service.js';
import { browserOf, type Browser } from './browser.js';
import { rateLimited } from './store-error.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export interface BrowserLimit {
  name: string;
  /** Requests allowed within `window` milliseconds. */
  max: number;
  window: number;
  /** Whose requests are counted together. */
  per: (request: Request, browser: Browser) => string;
}

const ip = (request: Request) => request.ip ?? '';
const cart = (_: Request, browser: Browser) => browser.cartId;
/** Guards run before the body is checked, so it can hold anything. */
const field =
  (...names: string[]) =>
  ({ body }: Request) => {
    const values = (body ?? {}) as Record<string, unknown>;
    const value = names.map((name) => values[name]).find(Boolean);
    return typeof value === 'string' ? value.trim().toLowerCase() : '';
  };

const limit = (
  name: string,
  max: number,
  window: number,
  per: BrowserLimit['per'],
): BrowserLimit => ({ name, max, window, per });

/**
 * The storefront's limits. Many phones share one address with their operator, so the limits per
 * address are wide and those per bag, account or order number strict. Codes are limited per phone
 * and email by OtpService as well.
 */
export const LIMITS = {
  search: [limit('search', 60, MINUTE, ip)],
  newsletter: [limit('newsletter', 5, HOUR, ip)],
  sendCode: [
    limit('send-code-ip', 30, 10 * MINUTE, ip),
    limit(
      'send-code',
      3,
      10 * MINUTE,
      (request) => `${ip(request)}|${field('phone', 'email')(request)}`,
    ),
  ],
  // The phone is the one of the address, which the browser doesn't send again.
  sendCheckoutCode: [limit('send-code-ip', 30, 10 * MINUTE, ip)],
  checkCode: [limit('check-code-ip', 30, 10 * MINUTE, ip)],
  profile: [limit('profile', 20, MINUTE, ip)],
  cart: [limit('cart-ip', 60, MINUTE, ip), limit('cart', 30, MINUTE, cart)],
  startCheckout: [
    limit('start-checkout-ip', 30, HOUR, ip),
    limit('start-checkout', 10, 10 * MINUTE, cart),
  ],
  checkout: [
    limit('checkout-ip', 60, MINUTE, ip),
    limit('checkout', 30, MINUTE, cart),
  ],
  placeOrder: [
    limit('place-order-ip', 60, HOUR, ip),
    limit('place-order', 5, MINUTE, cart),
  ],
  // A guess at an order number must not pay off.
  trackOrder: [
    limit('track-order-ip', 10, 10 * MINUTE, ip),
    limit('track-order', 5, 10 * MINUTE, field('orderNumber')),
  ],
  claimOrder: [limit('claim-order', 20, 10 * MINUTE, ip)],
  acceptInvite: [limit('accept-invite', 20, HOUR, ip)],
  staffLogin: [
    limit('staff-login-all', 200, HOUR, () => 'all'),
    limit('staff-login-ip', 20, HOUR, ip),
    limit('staff-login', 5, 15 * MINUTE, field('email')),
  ],
} satisfies Record<string, BrowserLimit[]>;

/** Changes per staff member and minute; one photo takes three calls. */
const STAFF_CHANGES = 60;
const STAFF_PHOTO_CALLS = 200;

/** Counts what browsers ask for. The storefront's server is never held back: it asks for everyone. */
@Injectable()
export class BrowserLimits {
  private readonly logger = new Logger(BrowserLimits.name);

  constructor(private readonly redis: RedisService) {}

  async check(request: Request, limits: BrowserLimit[]): Promise<void> {
    const browser = browserOf(request);
    if (!browser) return;
    for (const { name, max, window, per } of limits) {
      // Hashed: no phone numbers or emails among the keys.
      const who = createHash('sha256')
        .update(per(request, browser))
        .digest('base64url');
      const wait = await this.count(`store:limit:${name}:${who}`, max, window);
      if (wait > 0) throw rateLimited(wait);
    }
  }

  /** Changes made in the console, counted per staff member. */
  async checkStaff(request: Request, staffId: string): Promise<void> {
    if (request.method === 'GET') return;
    const photo = /^\/api\/admin\/media\//i.test(request.originalUrl);
    await this.check(request, [
      photo
        ? limit('staff-photos', STAFF_PHOTO_CALLS, MINUTE, () => staffId)
        : limit('staff-changes', STAFF_CHANGES, MINUTE, () => staffId),
    ]);
  }

  /** Seconds to wait; 0 when it may go on. The shop stays open when Redis doesn't answer. */
  private async count(key: string, max: number, window: number) {
    try {
      if ((await this.redis.increment(key, window)) <= max) return 0;
      const left = await this.redis.client.pttl(key);
      return Math.max(1, Math.ceil(left / 1000));
    } catch (error) {
      this.logger.error(`Could not count a request: ${String(error)}`);
      return 0;
    }
  }
}

const LIMITS_KEY = 'browserLimits';

@Injectable()
export class BrowserLimitsGuard implements CanActivate {
  constructor(
    private readonly limits: BrowserLimits,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    await this.limits.check(
      context.switchToHttp().getRequest<Request>(),
      this.reflector.get<BrowserLimit[]>(LIMITS_KEY, context.getHandler()),
    );
    return true;
  }
}

/** Limits how often browsers may use a route. */
export const LimitBrowsers = (limits: BrowserLimit[]) =>
  applyDecorators(
    SetMetadata(LIMITS_KEY, limits),
    UseGuards(BrowserLimitsGuard),
  );
