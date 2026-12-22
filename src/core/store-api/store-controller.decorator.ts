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
