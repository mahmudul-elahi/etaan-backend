import { z } from 'zod';
import {
  amount,
  id,
  line,
  multiline,
  pastDay,
  someAmount,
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
import {
  PaymentDirection,
  PayMethod,
  PayoutStatus,
} from '../../generated/prisma/enums.js';

export const MAX_PAYMENTS_EXPORT = 5000;

const text = line(0, 100).nullish();

// ---- Payments and invoices ----

export const paymentSchema = z
  .object({
    /** `courier` is written by payouts. */
    method: z.enum(['cash', 'bkash', 'nagad', 'rocket', 'bank']),
    amount: someAmount,
    reference: text,
    note: multiline(0, 500).nullish(),
    version,
  })
  .refine(({ method, reference }) => method === 'cash' || !!reference, {
    path: ['reference'],
  });
export const reversalSchema = z.object({ reason: line(1, 200), version });

const paymentFilters = {
  /** Part of an order number or of a reference. */
  q: search,
  method: optional(z.enum(PayMethod)),
  direction: optional(z.enum(PaymentDirection)),
  ...period,
  sort: sortBy('at', 'amount'),
};
export const paymentListSchema = z.object({ ...paymentFilters, ...paging });
export const paymentExportSchema = z.object(paymentFilters);
export const invoiceListSchema = z.object({
  q: search,
  ...period,
  sort: sortBy('number', 'issuedAt', 'total'),
  ...paging,
});

// ---- Couriers ----

const trackingLink = z
  .string()
  .trim()
  .max(300)
  .refine(
    (link) =>
      link === '' ||
      (/^https:\/\/[^\s<>"]+$/.test(link) &&
        link.includes('{number}') &&
        URL.canParse(link.replace('{number}', '1'))),
  );
const courierFields = {
  name: line(1, 60),
  phone: line(0, 25),
  trackingLink,
  fees: z.object({ inside_dhaka: amount, outside_dhaka: amount }),
  active: z.boolean(),
};
export const courierCreateSchema = z.object(courierFields);
export const courierUpdateSchema = z.object({ ...courierFields, version });
export const parcelListSchema = z.object({
  /** Part of an order number, a phone number or a tracking number. */
  q: search,
  courier: optional(id),
  state: optional(z.enum(['late', 'on_the_way', 'failed'])),
  sort: sortBy('days', 'toCollect'),
  ...paging,
});

// ---- Payouts ----

export const payoutListSchema = z.object({
  courier: optional(id),
  status: optional(z.enum(PayoutStatus)),
  sort: sortBy('paidAt', 'expected', 'received'),
  ...paging,
});
export const openParcelsSchema = z.object({ courier: id });
export const payoutCreateSchema = z.object({
  courier: id,
  paidAt: pastDay,
  reference: line(1, 100),
  received: amount,
  orderIds: z.array(id).min(1).max(200).refine(unique),
  note: multiline(0, 500),
});
export const explainSchema = z.object({ reason: line(1, 200), version });

export type PaymentInput = z.output<typeof paymentSchema>;
export type Reversal = z.output<typeof reversalSchema>;
export type PaymentList = z.output<typeof paymentListSchema>;
export type PaymentFilters = z.output<typeof paymentExportSchema>;
export type InvoiceList = z.output<typeof invoiceListSchema>;
export type CourierCreate = z.output<typeof courierCreateSchema>;
export type CourierUpdate = z.output<typeof courierUpdateSchema>;
export type ParcelList = z.output<typeof parcelListSchema>;
export type PayoutList = z.output<typeof payoutListSchema>;
export type PayoutCreate = z.output<typeof payoutCreateSchema>;
export type Explanation = z.output<typeof explainSchema>;
