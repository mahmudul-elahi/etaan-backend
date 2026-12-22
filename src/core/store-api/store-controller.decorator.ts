import {
  applyDecorators,
  Controller,
  UseGuards,
  UseInterceptors,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { ApiTags } from '@nestjs/swagger';
import { BypassTransform } from '../decorators/bypass-transform.decorator.js';
import { StoreEnvelopeInterceptor } from './store-envelope.interceptor.js';
import { StorefrontKeyGuard } from './storefront-key.guard.js';

/** Every route the storefront's server calls is under /api/store (no version in the path). */
export const STORE_PREFIX = 'store';
/** The same as a URL path, for code that only sees the request. */
export const STORE_PATH = `/api/${STORE_PREFIX}`;

/**
 * A controller of the storefront API, served under /api/store/<path>. It answers in the
 * storefront's contract, `{ data, meta? }` and `{ error: { … } }`, not in the /api/v1 envelope.
 *
 * `@Public()` only switches off the /api/v1 token check. Routes that need someone signed in use
 * `CustomerGuard` or `@StaffCan()`.
 *
 * Keep it below a controller's own `@UseGuards()`: the lowest decorator's guards run first, and the
 * storefront's key comes before anything else.
 */
export const StoreController = (path: string, tag: string) =>
  applyDecorators(
    Controller({
      path: path ? `${STORE_PREFIX}/${path}` : STORE_PREFIX,
      version: VERSION_NEUTRAL,
    }),
    Public(),
    BypassTransform(),
    UseGuards(StorefrontKeyGuard),
    UseInterceptors(StoreEnvelopeInterceptor),
    ApiTags(`Storefront · ${tag}`),
  );
