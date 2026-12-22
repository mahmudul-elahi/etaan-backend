import { z } from 'zod';
import {
  Courier,
  DeliveryStatus,
  MoneyStatus,
} from '../../generated/prisma/enums.js';
import { bdPhone } from '../store-auth/store-auth.schemas.js';
import { addressSchema, line } from './address.js';

export const MY_ORDERS_PAGE_SIZE = 10;
export const ADMIN_PAGE_SIZE = 50;

const orderId = z.string().regex(/^[A-Za-z0-9_-]{1,120}$/);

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
export const claimSchema = z.object({ orderId: orderId.optional() });

export type Track = z.output<typeof trackSchema>;
export type Claim = z.output<typeof claimSchema>;

// ---- Staff ----

/** An empty value in the address means the filter is off. */
const optional = <S extends z.ZodType>(schema: S) =>
  z.preprocess(
    (value) => (value === '' ? undefined : value),
    schema.optional(),
  );

export const adminOrderListSchema = z.object({
  /** An order number or a phone number, or part of one. */
  q: optional(z.string().trim().max(40)),
  status: optional(z.enum(DeliveryStatus)),
  payment: optional(z.enum(MoneyStatus)),
  /** Bangladesh days, both included. */
  from: optional(z.iso.date()),
  to: optional(z.iso.date()),
  page: optional(z.coerce.number().int().min(1).max(10_000)).default(1),
});

const version = z.int().positive();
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
      courier: z.enum(Courier),
      trackingNumber: line(1, 60),
      url: z
        .url({ protocol: /^https$/ })
        .max(300)
        .nullable(),
    }),
  }),
  z.object({ to: z.literal('cancelled'), version, reason: line(1, 200) }),
]);
export const contactSchema = z.object({ version, address: addressSchema });
export const noteSchema = z.object({
  /** Lines are fine, other control characters aren't. */
  text: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .regex(/^(?:[^\p{Cc}]|\n)*$/u),
});
export const settleSchema = z.object({
  ids: z.array(orderId).min(1).max(100),
});

export type AdminOrderList = z.output<typeof adminOrderListSchema>;
export type Move = z.output<typeof moveSchema>;
export type Contact = z.output<typeof contactSchema>;
export type Note = z.output<typeof noteSchema>;
