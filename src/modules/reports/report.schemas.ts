import { z } from 'zod';
import { day } from '../../core/store-api/fields.js';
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
  })
  .refine(({ from, to }) => from <= to && daysBetween(from, to) <= MAX_DAYS, {
    path: ['to'],
  });
export type ReportQuery = z.output<typeof reportQuerySchema>;
