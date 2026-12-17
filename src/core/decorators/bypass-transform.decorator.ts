import { applyDecorators, SetMetadata } from '@nestjs/common';
import { ApiExtension } from '@nestjs/swagger';

export const BYPASS_TRANSFORM_KEY = 'bypassTransform';
/** Tells the OpenAPI document not to show these responses inside the envelope. */
export const BYPASS_TRANSFORM_EXTENSION = 'x-bypass-transform';

/**
 * Sends the handler's result as is, without the `{ success, statusCode, data, timestamp }`
 * envelope: for files, streams, health checks and anything a third party reads.
 */
export const BypassTransform = () =>
  applyDecorators(
    SetMetadata(BYPASS_TRANSFORM_KEY, true),
    ApiExtension(BYPASS_TRANSFORM_EXTENSION, true),
  );
