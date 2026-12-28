import { z } from 'zod';
import {
  amount,
  line,
  someAmount,
  version,
} from '../../core/store-api/fields.js';
import { pictureSchema } from './pictures.js';

// What staff can set of the shop: PATCH /admin/settings/{store,delivery,invoice}.

/** An https address, or nothing. */
const link = z.union([
  z.literal(''),
  z.url({ protocol: /^https$/, hostname: z.regexes.domain }).max(300),
]);

export const storeSettingsSchema = z.object({
  name: line(1, 60),
  phone: line(0, 25),
  email: z.union([z.literal(''), z.email().max(254)]),
  address: z
    .string()
    .trim()
    .max(300)
    .regex(/^(?:[^\p{Cc}]|\n)*$/u),
  openingHours: line(0, 120),
  social: z.object({
    facebook: link,
    instagram: link,
    youtube: link,
    tiktok: link,
  }),
  // Null: the shop shows its own. Left out: it stays as it is.
  logo: pictureSchema.nullable().optional(),
  icon: pictureSchema.nullable().optional(),
  version,
});

const days = z.int().min(1).max(30);
const zone = <I extends string>(id: I) =>
  z.object({
    id: z.literal(id),
    name: line(1, 60),
    fee: amount,
    etaDays: z
      .object({ min: days, max: days })
      .refine(({ min, max }) => min <= max, { path: ['max'] }),
  });

export const deliverySettingsSchema = z.object({
  /** Both, always, in any order. */
  zones: z
    .array(
      z.discriminatedUnion('id', [zone('inside_dhaka'), zone('outside_dhaka')]),
    )
    .length(2)
    .refine(([a, b]) => a?.id !== b?.id),
  freeShippingThreshold: amount,
  codMaxAmount: someAmount,
  version,
});

export const invoiceSettingsSchema = z.object({
  bin: z.string().regex(/^(?:\d{13})?$/),
  vatPercent: z.number().positive().max(100).nullable(),
  version,
});

export type StoreSettings = z.output<typeof storeSettingsSchema>;
export type DeliverySettings = z.output<typeof deliverySettingsSchema>;
export type InvoiceSettings = z.output<typeof invoiceSettingsSchema>;
