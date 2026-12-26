import { z } from 'zod';
import { line, moment, unique } from '../../core/store-api/fields.js';
import { optional, paging } from '../../core/store-api/list-query.js';
import { slugSchema } from '../../core/store-api/slug.js';
import { ProductStatus } from '../../generated/prisma/enums.js';

const MAX_COLOURS = 6;
const MAX_PHOTOS_PER_COLOUR = 8;
export const MAX_EXPORT_ROWS = 5000;

const code = z.string().regex(/^[a-z0-9_/-]{1,80}$/);
const status = z.enum(ProductStatus);
/** Whole taka, in poisha. */
const price = z.int().positive().max(1_000_000_000).multipleOf(100);

const photoSchema = z.object({
  mediaId: z.string().regex(/^(med|seed)_[a-z0-9_-]{1,80}$/),
  colour: code,
  alt: z.string().trim().min(1).max(200),
});

/** Short lines: "100% cotton". */
const textLines = z.array(line(1, 120)).max(10).optional();
const barcode = z.string().regex(/^\S{0,20}$/);

/** A product as staff describe it, by hand or in a file. */
const described = {
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().min(1).max(2000),
  categoryId: code,
  ageGroup: code.nullable(),
  productType: code,
  fit: code.nullable(),
  season: code.nullable(),
  colours: z.array(code).min(1).max(MAX_COLOURS).refine(unique),
  sizes: z.array(z.string().min(1).max(20)).min(1).max(20).refine(unique),
  price,
  compareAtPrice: price.nullable(),
};
const isReduced = (p: { price: number; compareAtPrice: number | null }) =>
  p.compareAtPrice === null || p.compareAtPrice > p.price;

/** What staff edit. What may be left out stays as it is. */
const editableSchema = z
  .object({
    ...described,
    slug: slugSchema,
    status,
    /** Products have no search text of their own any more; an old console still sends it. */
    seoTitle: z.string().trim().max(60).optional(),
    seoDescription: z.string().trim().max(160).optional(),
    details: textLines,
    care: textLines,
    modelInfo: z
      .object({
        sizeWorn: z.string().min(1).max(20),
        heightCm: z.int().min(80).max(220),
      })
      .nullish(),
    /** When a draft goes live by itself. */
    publishAt: moment.nullish(),
    /** The numbers on the tags. Stock itself is changed with its own call. */
    stock: z
      .array(
        z.object({
          colour: code,
          size: z.string().min(1).max(20),
          barcode: barcode.optional(),
        }),
      )
      .max(400)
      .optional(),
    lowStockThreshold: z.int().min(0).max(99),
    photos: z.array(photoSchema).max(MAX_COLOURS * MAX_PHOTOS_PER_COLOUR),
  })
  .refine(isReduced, { path: ['compareAtPrice'] })
  .refine(
    ({ modelInfo, sizes }) => !modelInfo || sizes.includes(modelInfo.sizeWorn),
    {
      path: ['modelInfo'],
    },
  )
  .refine(photosFit, { path: ['photos'] });

/** Only of its own colours, up to 8 each, and at least one each before it may go live, now or later. */
function photosFit(product: {
  colours: string[];
  photos: { colour: string }[];
  status: ProductStatus;
  publishAt?: Date | null;
}): boolean {
  const count = (colour: string) =>
    product.photos.filter((photo) => photo.colour === colour).length;
  return (
    product.photos.every((photo) => product.colours.includes(photo.colour)) &&
    product.colours.every((colour) => count(colour) <= MAX_PHOTOS_PER_COLOUR) &&
    ((product.status !== 'active' && !product.publishAt) ||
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
        barcode: barcode.optional(),
      }),
    )
    .min(1)
    .max(400)
    .refine((list) => unique(list.map((c) => `${c.colour}|${c.size}`))),
});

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

export const adminProductListSchema = listSchema.extend(paging);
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
export type ProductListFilters = Omit<
  AdminProductList,
  'page' | 'pageSize' | 'sort'
>;

// ---- A file of products ----

export const importSchema = z.object({
  rows: z
    .array(z.looseObject({ line: z.int().min(0).max(1_000_000) }))
    .min(1)
    .max(100),
});
/** Checked line by line: a bad one doesn't stop the others. */
export const importRowSchema = z
  .object(described)
  .refine(isReduced, { path: ['compareAtPrice'] });
export type ProductImport = z.output<typeof importSchema>;
export type ImportRow = z.output<typeof importRowSchema>;

// ---- Quick changes in the list ----

export const quickSchema = z
  .object({
    version: z.int().positive(),
    price,
    compareAtPrice: price.nullable(),
    status,
    categoryId: code,
  })
  .refine(isReduced, { path: ['compareAtPrice'] });
export type QuickChange = z.output<typeof quickSchema>;

export const costSchema = z.object({
  cost: z.int().min(0).max(1_000_000_000).nullable(),
});

// ---- One change for many products ----

const changeIds = z
  .array(z.string().min(1).max(80))
  .min(1)
  .max(100)
  .refine(unique);
export const changeSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('price'),
    step: z.discriminatedUnion('by', [
      z.object({ by: z.literal('percent'), value: z.int().min(-90).max(300) }),
      z.object({
        by: z.literal('amount'),
        value: z.int().min(-1_000_000_000).max(1_000_000_000),
      }),
    ]),
  }),
  z.object({ kind: z.literal('sale'), percent: z.int().min(1).max(90) }),
  z.object({ kind: z.literal('endSale') }),
  z.object({ kind: z.literal('season'), season: code }),
  z.object({ kind: z.literal('lowStock'), value: z.int().min(0).max(99) }),
  z.object({
    kind: z.literal('collection'),
    collectionId: z.string().min(1).max(80),
  }),
]);
export const changePreviewSchema = z.object({
  ids: changeIds,
  change: changeSchema,
});
export const changesSchema = changePreviewSchema.extend({
  reason: line(1, 200),
  check: z.string().min(1).max(100),
});
export type BulkChange = z.output<typeof changeSchema>;
export type ChangePreview = z.output<typeof changePreviewSchema>;
export type Changes = z.output<typeof changesSchema>;

// ---- Products in front of a category ----

export const arrangeQuerySchema = z.object({ category: code });
export const arrangeSchema = z.object({
  category: code,
  version: z.int().positive(),
  productIds: z.array(z.string().min(1).max(80)).max(100).refine(unique),
});
export type Arrange = z.output<typeof arrangeSchema>;
