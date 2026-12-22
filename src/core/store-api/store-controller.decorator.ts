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

/** What is under /api without being for the storefront: the versioned API and the health checks. */
const NOT_STORE = /^\/api\/(v\d+|health)([/?]|$)/i;

/**
 * Whether a URL belongs to the storefront API, for code that only sees the request: everything
 * under /api but /api/v1 and /api/health, so an unknown path is answered in its contract too.
 */
export const isStoreUrl = (url: string) =>
  /^\/api\//i.test(url) && !NOT_STORE.test(url);

/**
 * A controller of the storefront API, served under /api/<path>, with no version. It answers in the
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
      path,
      version: VERSION_NEUTRAL,
    }),
    Public(),
    BypassTransform(),
    UseGuards(StorefrontKeyGuard),
    UseInterceptors(StoreEnvelopeInterceptor),
    ApiTags(`Storefront · ${tag}`),
  );
