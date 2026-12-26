import { z } from 'zod';
import { id, unique } from '../../core/store-api/fields.js';
import { optional, paging, search } from '../../core/store-api/list-query.js';

export const itemActionSchema = z.enum([
  'on',
  'off',
  'copy',
  'delete',
  'restore',
]);
export const itemIdsSchema = z.object({
  ids: z.array(id).min(1).max(100).refine(unique),
});
export const binListSchema = z.object({
  q: search,
  kind: optional(z.string().max(40)),
  ...paging,
});

export type ItemAction = z.output<typeof itemActionSchema>;
export type BinList = z.output<typeof binListSchema>;
