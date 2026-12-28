import { z } from 'zod';
import {
  id,
  line,
  moment,
  someAmount,
  unique,
  version,
} from '../../core/store-api/fields.js';
import {
  optional,
  paging,
  search,
  sortBy,
} from '../../core/store-api/list-query.js';
import { DiscountKind, DiscountScope } from '../../generated/prisma/enums.js';
import { codeBannerSchema, saleBannerSchema } from '../content/pictures.js';

export const CODE_MAX = 20;

/** A category's id is its path: "men/shirts". */
const categoryPath = z.string().min(1).max(200);

/** What a code is for. Nothing chosen would be a code for nothing: that is refused. */
const scopeSchema = z
  .object({
    type: z.enum(DiscountScope),
    ids: z.array(categoryPath).max(200).refine(unique),
  })
  .refine(({ type, ids }) => (type === 'all') === (ids.length === 0), {
    path: ['ids'],
  });

const limit = z.int().min(1).max(1_000_000).nullable();
const discountFields = z.object({
  /** Capitals and digits only: the storefront shows no other codes. */
  code: z
    .string()
    .trim()
    .toUpperCase()
    .min(3)
    .max(CODE_MAX)
    .regex(/^[A-Z0-9]+$/),
  kind: z.enum(DiscountKind),
  value: z.int().min(0),
  maxDiscount: someAmount.nullable(),
  minSpend: someAmount.nullable(),
  startsAt: moment,
  endsAt: moment.nullable(),
  usageLimit: limit,
  perPhoneLimit: limit,
  excludeSaleItems: z.boolean(),
  active: z.boolean(),
});

/** Percent 1–90, an amount of whole taka, or 0 for free delivery. */
const isValue = ({ kind, value }: z.output<typeof discountFields>) => {
  if (kind === 'percent') return value >= 1 && value <= 90;
  if (kind === 'amount') return someAmount.safeParse(value).success;
  return value === 0;
};
const checked = <S extends z.ZodType<z.output<typeof discountFields>>>(
  schema: S,
) =>
  schema
    .refine(isValue, { path: ['value'] })
    .refine(
      ({ kind, maxDiscount }) => kind === 'percent' || maxDiscount === null,
      { path: ['maxDiscount'] },
    )
    .refine(({ startsAt, endsAt }) => endsAt === null || endsAt > startsAt, {
      path: ['endsAt'],
    });

export const discountCreateSchema = checked(
  discountFields.extend({
    scope: scopeSchema.default({ type: 'all', ids: [] }),
    banner: codeBannerSchema.nullable().default(null),
  }),
);
export const discountUpdateSchema = checked(
  discountFields.extend({
    version,
    // Left out: they stay as they are.
    scope: scopeSchema.optional(),
    banner: codeBannerSchema.nullable().optional(),
  }),
);
export const discountListSchema = z.object({
  q: search,
  status: optional(z.enum(['scheduled', 'active', 'ended', 'off'])),
  sort: sortBy('code', 'used', 'given', 'ends'),
  ...paging,
});

/** Of each item. */
const perCustomerLimit = z.int().min(1).max(10);
const flashFields = z.object({
  title: line(1, 80),
  startsAt: moment,
  endsAt: moment,
  items: z
    .array(z.object({ productId: id, salePrice: someAmount }))
    .min(1)
    .max(200)
    .refine((items) => unique(items.map(({ productId }) => productId))),
});
const inOrder = <S extends z.ZodType<{ startsAt: Date; endsAt: Date }>>(
  schema: S,
) =>
  schema.refine(({ startsAt, endsAt }) => endsAt > startsAt, {
    path: ['endsAt'],
  });
export const flashCreateSchema = inOrder(
  flashFields.extend({
    perCustomerLimit: perCustomerLimit.default(2),
    banner: saleBannerSchema.nullable().default(null),
  }),
);
export const flashUpdateSchema = inOrder(
  flashFields.extend({
    version,
    // Left out: they stay as they are.
    perCustomerLimit: perCustomerLimit.optional(),
    banner: saleBannerSchema.nullable().optional(),
  }),
);
export const categoryProductsSchema = z.object({ categoryId: categoryPath });
export const flashListSchema = z.object({
  sort: sortBy('title', 'starts', 'ends'),
  ...paging,
});

export type Scope = z.output<typeof scopeSchema>;
export type DiscountCreate = z.output<typeof discountCreateSchema>;
export type DiscountUpdate = z.output<typeof discountUpdateSchema>;
export type DiscountList = z.output<typeof discountListSchema>;
export type FlashCreate = z.output<typeof flashCreateSchema>;
export type FlashUpdate = z.output<typeof flashUpdateSchema>;
export type FlashList = z.output<typeof flashListSchema>;
