import { applyDecorators } from '@nestjs/common';
import { Idempotent } from '@nestjs/idempotency';
import { ApiHeader } from '@nestjs/swagger';

/**
 * A POST that may arrive twice (a double click, a retry after a lost answer). With the same
 * `Idempotency-Key` it runs once and gives the same answer again for a day. What failed changed
 * nothing, so it isn't kept: the same key may try again.
 */
export const Repeatable = () =>
  applyDecorators(
    Idempotent({ storeIf: (status) => status < 400 }),
    ApiHeader({ name: 'idempotency-key', required: false }),
  );
