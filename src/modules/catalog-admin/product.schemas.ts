import { z } from 'zod';
import { slugSchema } from '../../core/store-api/slug.js';
import { ProductStatus } from '../../generated/prisma/enums.js';

const MAX_COLOURS = 6;
const MAX_PHOTOS_PER_COLOUR = 8;
export const MAX_EXPORT_ROWS = 5000;
export const ADMIN_PAGE_SIZE = 50;

const code = z.string().regex(/^[a-z0-9_/-]{1,80}$/);
const status = z.enum(ProductStatus);
const unique = (list: string[]) => new Set(list).size === list.length;
/** Whole taka, in poisha. */
const price = z.int().positive().max(1_000_000_000).multipleOf(100);

const photoSchema = z.object({
  mediaId: z.string().regex(/^(med|seed)_[a-z0-9_-]{1,80}$/),
  colour: code,
  alt: z.string().trim().min(1).max(200),
});

/** What staff edit. Empty search text means: use the name and the description. */
const editableSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    slug: slugSchema,
    description: z.string().trim().min(1).max(2000),
    categoryId: code,
    ageGroup: code.nullable(),
    productType: code,
    fit: code.nullable(),
    season: code.nullable(),
    status,
    colours: z.array(code).min(1).max(MAX_COLOURS).refine(unique),
    sizes: z.array(z.string().min(1).max(20)).min(1).max(20).refine(unique),
    price,
    compareAtPrice: price.nullable(),
    seoTitle: z.string().trim().max(60),
    seoDescription: z.string().trim().max(160),
    lowStockThreshold: z.int().min(0).max(99),
    photos: z.array(photoSchema).max(MAX_COLOURS * MAX_PHOTOS_PER_COLOUR),
  })
  .refine((p) => p.compareAtPrice === null || p.compareAtPrice > p.price, {
    path: ['compareAtPrice'],
  })
  .refine(photosFit, { path: ['photos'] });

/** Only of its own colours, up to 8 each, and at least one each before it may go live. */
function photosFit(product: {
  colours: string[];
  photos: { colour: string }[];
  status: ProductStatus;
}): boolean {
  const count = (colour: string) =>
    product.photos.filter((photo) => photo.colour === colour).length;
  return (
    product.photos.every((photo) => product.colours.includes(photo.colour)) &&
    product.colours.every((colour) => count(colour) <= MAX_PHOTOS_PER_COLOUR) &&
    (product.status !== 'active' ||
      product.colours.every((colour) => count(colour) > 0))
  );
}

export const productCreateSchema = editableSchema;
/** With the version the editor loaded: an older one is refused, never merged. */
export const productUpdateSchema = editableSchema.and(
  z.object({ version: z.int().positive() }),
);

const ids = z.array(z.string().min(1).max(80)).min(1).max(100);
export const productBulkSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('publish'), ids }),
  z.object({ action: z.literal('archive'), ids }),
  z.object({ action: z.literal('setCategory'), ids, categoryId: code }),
]);

export const stockUpdateSchema = z.object({
  /** Only what changed, each with the number the editor loaded. */
  changes: z
    .array(
      z.object({
        colour: z.string().min(1).max(80),
        size: z.string().min(1).max(20),
        from: z.int().min(0),
        to: z.int().min(0).max(9999),
      }),
    )
    .min(1)
    .max(400)
    .refine((list) => unique(list.map((c) => `${c.colour}|${c.size}`))),
});

/** An empty value in the address means the filter is off. */
const optional = <S extends z.ZodType>(schema: S) =>
  z.preprocess(
    (value) => (value === '' ? undefined : value),
    schema.optional(),
  );
const listSchema = z.object({
  q: optional(z.string().trim().max(100)),
  status: optional(status),
  category: optional(code),
  type: optional(code),
  season: optional(code),
  fit: optional(code),
  stock: optional(z.enum(['in_stock', 'low', 'out'])),
  sort: optional(
    z.enum(['name', '-name', 'price', '-price', 'updated', '-updated']),
  ).default('-updated'),
});

export const adminProductListSchema = listSchema.extend({
  page: optional(z.coerce.number().int().min(1).max(10_000)).default(1),
});
export const productExportSchema = listSchema.extend({
  /** The ticked rows, comma-separated, instead of the filters. */
  ids: z.preprocess(
    (value) =>
      typeof value === 'string' && value ? value.split(',') : undefined,
    ids.optional(),
  ),
});

export type ProductInput = z.output<typeof productCreateSchema>;
export type ProductUpdate = z.output<typeof productUpdateSchema>;
export type ProductBulk = z.output<typeof productBulkSchema>;
export type StockUpdate = z.output<typeof stockUpdateSchema>;
export type AdminProductList = z.output<typeof adminProductListSchema>;
export type ProductExport = z.output<typeof productExportSchema>;
export type ProductListFilters = Omit<AdminProductList, 'page' | 'sort'>;
