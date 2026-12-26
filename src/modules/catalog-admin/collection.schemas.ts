import { z } from 'zod';
import { id, line, unique, version } from '../../core/store-api/fields.js';
import { paging, search, sortBy } from '../../core/store-api/list-query.js';

export const MAX_IN_COLLECTION = 100;
export const MAX_COLLECTION_NAME = 80;

const fields = {
  name: line(1, MAX_COLLECTION_NAME),
  active: z.boolean(),
  /** In the order the shop shows them. */
  productIds: z.array(id).min(1).max(MAX_IN_COLLECTION).refine(unique),
};
export const collectionCreateSchema = z.object(fields);
export const collectionUpdateSchema = z.object({ ...fields, version });
export const collectionListSchema = z.object({
  q: search,
  sort: sortBy('name', 'products', 'updated'),
  ...paging,
});

export type CollectionCreate = z.output<typeof collectionCreateSchema>;
export type CollectionUpdate = z.output<typeof collectionUpdateSchema>;
export type CollectionList = z.output<typeof collectionListSchema>;
