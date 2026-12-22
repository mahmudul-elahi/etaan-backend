import { Injectable, type PipeTransform } from '@nestjs/common';
import type { z } from 'zod';
import { StoreError } from './store-error.js';

/**
 * Checks a body or query against a schema: `@Body(new StoreInput(schema))`. What doesn't fit is a
 * 422 VALIDATION_FAILED that names each field, as the storefront's contract asks.
 */
@Injectable()
export class StoreInput<S extends z.ZodType> implements PipeTransform<
  unknown,
  z.output<S>
> {
  constructor(private readonly schema: S) {}

  transform(value: unknown): z.output<S> {
    const parsed = this.schema.safeParse(value ?? {});
    if (parsed.success) return parsed.data;
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of parsed.error.issues) {
      const field = issue.path.join('.') || '(root)';
      (fieldErrors[field] ??= []).push(issue.code.toUpperCase());
    }
    throw new StoreError(422, 'VALIDATION_FAILED', 'Invalid request.', {
      fieldErrors,
    });
  }
}
