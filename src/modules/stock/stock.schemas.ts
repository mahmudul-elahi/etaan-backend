import { z } from 'zod';
import {
  amount,
  day,
  email,
  id,
  line,
  multiline,
  unique,
  version,
} from '../../core/store-api/fields.js';
import {
  optional,
  paging,
  period,
  search,
  sortBy,
} from '../../core/store-api/list-query.js';
import { PurchaseStatus, StockReason } from '../../generated/prisma/enums.js';

const skusOnce = (lines: { skuId: string }[]) =>
  unique(lines.map(({ skuId }) => skuId));

export const stockListSchema = z.object({
  q: search,
  /** A category path; the ones below it count too. */
  category: optional(z.string().max(200)),
  stock: optional(z.enum(['low', 'out'])),
  sort: sortBy('qty', 'name'),
  ...paging,
});
export const stockHistorySchema = z.object({
  /** Part of a product's name or of an order number. */
  q: search,
  reason: optional(z.enum(StockReason)),
  ...period,
  sort: sortBy('at'),
  ...paging,
});
export const stockCountSchema = z.object({
  lines: z
    .array(
      z.object({
        skuId: id,
        /** What the page showed. */
        expected: z.int().min(0),
        counted: z.int().min(0).max(100_000),
      }),
    )
    .min(1)
    .max(500)
    .refine(skusOnce),
  note: multiline(0, 500),
});

/** Why staff change the stock by hand. A mistake is put right with another change. */
export const ADJUST_REASONS = [
  'damaged',
  'lost',
  'found',
  'gift',
  'other',
] as const satisfies StockReason[];
export const stockAdjustSchema = z
  .object({
    lines: z
      .array(
        z
          .object({
            skuId: id,
            /** What the page showed. */
            expected: z.int().min(0).max(1_000_000),
            /** Pieces that came or went. */
            change: z
              .int()
              .min(-10_000)
              .max(10_000)
              .refine((change) => change !== 0),
          })
          .refine(({ expected, change }) => expected + change >= 0, {
            path: ['change'],
          }),
      )
      .min(1)
      .max(200)
      .refine(skusOnce),
    reason: z.enum(ADJUST_REASONS),
    note: multiline(0, 500),
  })
  .refine(({ reason, note }) => reason !== 'other' || note !== '', {
    path: ['note'],
  });

const supplierFields = {
  name: line(1, 100),
  phone: line(0, 25),
  email: z.literal('').or(email),
  address: multiline(0, 300),
  note: multiline(0, 500),
  active: z.boolean(),
};
export const supplierListSchema = z.object({
  q: search,
  sort: sortBy('name', 'purchases', 'spent', 'last'),
  ...paging,
});
export const supplierCreateSchema = z.object(supplierFields);
export const supplierUpdateSchema = z.object({ ...supplierFields, version });

const purchaseFields = {
  supplierId: id,
  date: day,
  extraCost: amount,
  note: multiline(0, 500),
  lines: z
    .array(
      z.object({
        skuId: id,
        qty: z.int().min(1).max(10_000),
        /** Poisha a piece. */
        cost: amount.max(10_000_000),
      }),
    )
    .min(1)
    .max(200)
    .refine(skusOnce),
};
/** What the database can hold. */
const canBeSaved = ({
  extraCost,
  lines,
}: {
  extraCost: number;
  lines: { qty: number; cost: number }[];
}) =>
  extraCost + lines.reduce((sum, { qty, cost }) => sum + qty * cost, 0) <=
  2_000_000_000;
export const purchaseListSchema = z.object({
  /** Part of a purchase number or of a supplier's name. */
  q: search,
  supplier: optional(id),
  status: optional(z.enum(PurchaseStatus)),
  sort: sortBy('number', 'date', 'pieces', 'total'),
  ...paging,
});
export const purchaseCreateSchema = z
  .object(purchaseFields)
  .refine(canBeSaved, { path: ['lines'] });
export const purchaseUpdateSchema = z
  .object({ ...purchaseFields, version })
  .refine(canBeSaved, { path: ['lines'] });

export type StockList = z.output<typeof stockListSchema>;
export type StockHistory = z.output<typeof stockHistorySchema>;
export type StockCount = z.output<typeof stockCountSchema>;
export type StockAdjust = z.output<typeof stockAdjustSchema>;
export type SupplierList = z.output<typeof supplierListSchema>;
export type SupplierCreate = z.output<typeof supplierCreateSchema>;
export type SupplierUpdate = z.output<typeof supplierUpdateSchema>;
export type PurchaseList = z.output<typeof purchaseListSchema>;
export type PurchaseCreate = z.output<typeof purchaseCreateSchema>;
export type PurchaseUpdate = z.output<typeof purchaseUpdateSchema>;
