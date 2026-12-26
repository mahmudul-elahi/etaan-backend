import { z } from 'zod';
import {
  amount,
  id,
  line,
  moment,
  multiline,
  someAmount,
  unique,
  version,
} from '../../core/store-api/fields.js';
import {
  optional,
  paging,
  period,
  search,
} from '../../core/store-api/list-query.js';
import { ALL_DISTRICTS, districtName } from '../../core/geo/districts.js';
import {
  CallResult,
  DeliveryStatus,
  MoneyStatus,
  OrderSource,
} from '../../generated/prisma/enums.js';
import { bdPhone } from '../store-auth/store-auth.schemas.js';
import { addressSchema } from './address.js';

export const MY_ORDERS_PAGE_SIZE = 10;
export const MAX_EXPORT_ROWS = 5000;

// ---- Customers ----

/** Anything that isn't a page number is page 1. */
export const myOrdersSchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).catch(1),
});
export const trackSchema = z.object({
  orderNumber: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9-]{4,24}$/),
  phone: bdPhone,
});
/** The order placed just before signing in, if any. */
export const claimSchema = z.object({ orderId: id.optional() });

export type Track = z.output<typeof trackSchema>;
export type Claim = z.output<typeof claimSchema>;

// ---- Staff ----

/** Totals in taka: from (included) and to (not included), poisha. */
export const AMOUNTS = {
  'under-1000': [0, 100_000],
  '1000-3000': [100_000, 300_000],
  '3000-5000': [300_000, 500_000],
  'over-5000': [500_000, undefined],
} as const;

/** By its code or by its name, as rows show it. */
const district = z.string().transform((value, context) => {
  const wanted = value.toLowerCase();
  const code = ALL_DISTRICTS.find(
    (entry) => entry === wanted || districtName(entry).toLowerCase() === wanted,
  );
  if (code) return code;
  context.addIssue({ code: 'custom' });
  return z.NEVER;
});

const filters = {
  /** An order number or a phone number, or part of one. */
  q: search,
  status: optional(z.enum(DeliveryStatus)),
  payment: optional(z.enum(MoneyStatus)),
  ...period,
  source: optional(z.enum(OrderSource)),
  tag: optional(id),
  amount: optional(z.enum(Object.keys(AMOUNTS) as [keyof typeof AMOUNTS])),
  courier: optional(id),
  district: optional(district),
  /** Staff promised to call, and it is time. */
  call: optional(z.literal('due')),
};
export const adminOrderListSchema = z.object({ ...filters, ...paging });
export const orderExportSchema = z.object(filters);

const trackingNumber = line(1, 60);
export const moveSchema = z.discriminatedUnion('to', [
  z.object({
    to: z.enum([
      'confirmed',
      'packed',
      'delivered',
      'delivery_failed',
      'returned',
    ]),
    version,
  }),
  z.object({
    to: z.literal('shipped'),
    version,
    courier: z.object({
      /** One of the shop's couriers that is switched on. */
      courier: id,
      trackingNumber,
      /** Only for a courier without a tracking link of its own. */
      url: z
        .url({ protocol: /^https$/ })
        .max(300)
        .nullish()
        .transform((url) => url ?? null),
    }),
  }),
  z.object({ to: z.literal('cancelled'), version, reason: line(1, 200) }),
]);
export const contactSchema = z.object({ version, address: addressSchema });
export const noteSchema = z.object({ text: multiline(1, 500) });
export const settleSchema = z.object({ ids: z.array(id).min(1).max(100) });

// ---- The order desk ----

const lines = z
  .array(z.object({ skuId: id, qty: z.int().min(1).max(100) }))
  .min(1)
  .max(50)
  .refine((list) => unique(list.map(({ skuId }) => skuId)));

const percent = {
  kind: z.literal('percent'),
  value: z.int().min(1).max(100),
};
const taka = { kind: z.literal('amount'), value: someAmount };
const reason = line(1, 200);
const discount = z.discriminatedUnion('kind', [
  z.object({ ...percent, reason }),
  z.object({ ...taka, reason }),
]);

export const quoteSchema = z.object({
  /** The order whose items are being changed: its own pieces are free for it. */
  orderId: id.optional(),
  lines,
  districtCode: z
    .string()
    .refine((code) => ALL_DISTRICTS.includes(code))
    .nullable(),
  discount: z
    .discriminatedUnion('kind', [z.object(percent), z.object(taka)])
    .nullable(),
});
export const customerLookupSchema = z.object({ phone: bdPhone });
export const orderCreateSchema = z.object({
  source: z.enum(['phone', 'facebook', 'instagram', 'whatsapp', 'walk_in']),
  lines,
  address: addressSchema,
  discount: discount.nullable(),
  note: multiline(0, 500),
  confirmed: z.boolean(),
  /** What staff told the customer. */
  total: amount,
  /** The unfinished checkout they called about. */
  checkoutId: id.optional(),
});
export const linesSchema = z.object({
  lines,
  discount: discount.nullable(),
  total: amount,
  version,
});
export const callSchema = z
  .object({
    result: z.enum(CallResult),
    /** When to call again. */
    callAt: moment.nullable(),
    note: multiline(0, 500),
  })
  .refine(({ result, callAt }) => (result === 'later') === (callAt !== null), {
    path: ['callAt'],
  });
export const labelsSchema = z.object({
  tags: z.array(id).max(20).refine(unique),
  assigneeId: id.nullable(),
  version,
});
const ids = z.array(id).min(1).max(50).refine(unique);
export const orderBulkSchema = z.discriminatedUnion('to', [
  z.object({ to: z.enum(['confirmed', 'packed']), ids }),
  z.object({
    to: z.literal('shipped'),
    courier: id,
    parcels: z
      .array(z.object({ id, trackingNumber }))
      .min(1)
      .max(50)
      .refine((list) => unique(list.map((parcel) => parcel.id))),
  }),
]);

export type AdminOrderList = z.output<typeof adminOrderListSchema>;
export type OrderFilters = z.output<typeof orderExportSchema>;
export type Move = z.output<typeof moveSchema>;
export type Contact = z.output<typeof contactSchema>;
export type Note = z.output<typeof noteSchema>;
export type WantedLine = z.output<typeof lines>[number];
export type StaffDiscount = z.output<typeof discount>;
export type Quote = z.output<typeof quoteSchema>;
export type OrderCreate = z.output<typeof orderCreateSchema>;
export type LinesChange = z.output<typeof linesSchema>;
export type Call = z.output<typeof callSchema>;
export type Labels = z.output<typeof labelsSchema>;
export type OrderBulk = z.output<typeof orderBulkSchema>;
