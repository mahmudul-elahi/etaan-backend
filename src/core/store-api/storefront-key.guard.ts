import { createHash, timingSafeEqual } from 'node:crypto';
import { Injectable, type CanActivate } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { env } from '../config/env.validation.js';
import { browserOf, STOREFRONT_KEY_HEADER } from './browser.js';
import { notFound, StoreError } from './store-error.js';

const digest = (value: string) => createHash('sha256').update(value).digest();

/** Whether the storefront's server sent this request. Everyone passes until STOREFRONT_API_KEY is set. */
export function isFromStorefront(request: Request): boolean {
  const key = env().STOREFRONT_API_KEY;
  if (!key) return true;
  const sent = request.header(STOREFRONT_KEY_HEADER);
  return !!sent && timingSafeEqual(digest(sent), digest(key));
}

/**
 * Who may use the storefront API: the storefront's server, with STOREFRONT_API_KEY. With
 * STOREFRONT_ORIGINS also browsers that are on the shop's own pages (see browser.ts).
 */
@Injectable()
export class StorefrontKeyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const browser = browserOf(request);
    if (!browser) {
      if (isFromStorefront(request)) return true;
      // Not a 401: the storefront reads that as "this customer is signed out".
      throw new StoreError(403, 'FORBIDDEN', 'Unknown caller.');
    }
    const { ADMIN_IP_ALLOWLIST } = env();
    if (
      browser.isStaff &&
      ADMIN_IP_ALLOWLIST.length > 0 &&
      !ADMIN_IP_ALLOWLIST.includes(request.ip ?? '')
    )
      throw notFound('Not found.');
    // Another site can make a visitor's browser send a request, cookies included. It can't read
    // the answer, so only changes have to come from the shop.
    if (!['GET', 'HEAD'].includes(request.method) && !browser.isFromShop)
      throw new StoreError(403, 'FORBIDDEN', 'Forbidden.');
    return true;
  }
}
