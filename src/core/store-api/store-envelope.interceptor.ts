import {
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { map, type Observable } from 'rxjs';

/** What a handler returns when the answer has `meta` beside `data` (pagination, facets). */
export class WithMeta {
  constructor(
    readonly data: unknown,
    readonly meta: Record<string, unknown>,
  ) {}
}

/** Wraps what a storefront handler returns as `{ data }` (or `{ data, meta }`); nothing stays empty. */
@Injectable()
export class StoreEnvelopeInterceptor implements NestInterceptor {
  intercept(
    _context: ExecutionContext,
    next: CallHandler,
  ): Observable<unknown> {
    return next.handle().pipe(
      map((result: unknown) => {
        if (result === undefined) return undefined;
        return result instanceof WithMeta
          ? { data: result.data, meta: result.meta }
          : { data: result };
      }),
    );
  }
}
