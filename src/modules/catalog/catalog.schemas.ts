import { z } from 'zod';
import { id } from '../../core/store-api/fields.js';
import { categoryPathSchema } from '../../core/store-api/slug.js';

/** `?size=S&size=M`: one value arrives as text, several as a list, none as nothing. */
const codes = z.preprocess(
  (value) =>
    value === undefined ? [] : Array.isArray(value) ? value : [value],
  z.array(z.string().min(1).max(40)).max(20),
);
const poisha = z.coerce.number().int().min(0).optional();

const filtersSchema = z.object({
  sort: z
    .enum([
      'relevance',
      'newest',
      'best_selling',
      'price_asc',
      'price_desc',
      'name_asc',
    ])
    .default('relevance'),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(48).default(24),
  size: codes,
  colour: codes,
  fit: codes,
  productType: codes,
  season: codes,
  priceMin: poisha,
  priceMax: poisha,
  inStock: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
});

export const productListSchema = filtersSchema.extend({
  category: categoryPathSchema.optional(),
  /** Only products of this flash sale, while it runs. */
  flashSale: id.optional(),
  /** What staff put together, in their order. */
  collection: id.optional(),
});
export const searchSchema = filtersSchema.extend({
  q: z.string().trim().min(1).max(100),
});
export const suggestSchema = z.object({
  q: z.string().trim().min(2).max(100),
});

export type ProductFilters = z.output<typeof filtersSchema>;
export type ProductListQuery = z.output<typeof productListSchema>;
export type SearchQuery = z.output<typeof searchSchema>;
