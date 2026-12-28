import { z } from 'zod';
import { day, id } from '../../core/store-api/fields.js';
import { optional } from '../../core/store-api/list-query.js';
import { daysBetween } from '../../core/time/dhaka-day.js';

const MAX_DAYS = 366;

export const REPORT_KINDS = [
  'sales-by-day',
  'sales-by-category',
  'sales-by-product',
  'sales-by-variant',
  'sales-by-district',
  'couriers',
  'profit-by-day',
  'profit-by-product',
  'stock',
] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

export const reportQuerySchema = z
  .object({
    from: day,
    to: day,
    /** Staff are going to save it as a file. */
    export: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    /** Of the stock report: a category with those below it, or the colours and sizes of a product. */
    categoryId: optional(z.string().max(200)),
    productId: optional(id),
  })
  .refine(({ from, to }) => from <= to && daysBetween(from, to) <= MAX_DAYS, {
    path: ['to'],
  });
export type ReportQuery = z.output<typeof reportQuerySchema>;
