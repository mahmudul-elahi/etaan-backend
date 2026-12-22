import { createHash, timingSafeEqual } from 'node:crypto';
import { Injectable, type CanActivate } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { env } from '../config/env.validation.js';
import { StoreError } from './store-error.js';

export const STOREFRONT_KEY_HEADER = 'x-storefront-key';

const digest = (value: string) => createHash('sha256').update(value).digest();

/** Whether the storefront's server sent this request. Everyone passes until STOREFRONT_API_KEY is set. */
export function isFromStorefront(request: Request): boolean {
  const key = env().STOREFRONT_API_KEY;
  if (!key) return true;
  const sent = request.header(STOREFRONT_KEY_HEADER);
  return !!sent && timingSafeEqual(digest(sent), digest(key));
}

/** With STOREFRONT_API_KEY set, only the storefront's server can use the storefront API. */
@Injectable()
export class StorefrontKeyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (isFromStorefront(context.switchToHttp().getRequest<Request>()))
      return true;
    // Not a 401: the storefront reads that as "this customer is signed out".
    throw new StoreError(403, 'FORBIDDEN', 'Unknown caller.');
  }
}
