import { Readable } from 'node:stream';
import {
  Injectable,
  StreamableFile,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';
import { map, type Observable } from 'rxjs';
import { BYPASS_TRANSFORM_KEY } from '../decorators/bypass-transform.decorator.js';

/** Every successful JSON response: `{ success: true, statusCode, data, timestamp }`. */
export interface ResponseEnvelope<T> {
  success: true;
  statusCode: number;
  data: T;
  timestamp: string;
}

/** Files and streams pass through untouched: wrapping them would break the download. */
const isRaw = (data: unknown) =>
  data instanceof StreamableFile ||
  data instanceof Readable ||
  data instanceof ReadableStream ||
  data instanceof globalThis.Response ||
  Buffer.isBuffer(data);

@Injectable()
export class TransformInterceptor<T> implements NestInterceptor<
  T,
  ResponseEnvelope<T> | T
> {
  constructor(private readonly reflector: Reflector) {}

  intercept(
    context: ExecutionContext,
    next: CallHandler<T>,
  ): Observable<ResponseEnvelope<T> | T> {
    if (
      context.getType() !== 'http' ||
      this.reflector.getAllAndOverride<boolean>(BYPASS_TRANSFORM_KEY, [
        context.getHandler(),
        context.getClass(),
      ])
    ) {
      return next.handle();
    }
    const response = context.switchToHttp().getResponse<Response>();
    return next.handle().pipe(
      map((data) => {
        // 204 has no body; files and streams go out as they are.
        if (response.statusCode === 204 || isRaw(data)) return data;
        return {
          success: true as const,
          statusCode: response.statusCode,
          data: data ?? null,
          timestamp: new Date().toISOString(),
        } as ResponseEnvelope<T>;
      }),
    );
  }
}
