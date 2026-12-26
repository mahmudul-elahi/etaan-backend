import { z } from 'zod';
import {
  id,
  line,
  multiline,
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
import {
  RefundMethod,
  ReturnKind,
  ReturnStatus,
} from '../../generated/prisma/enums.js';
import { bdPhone } from '../store-auth/store-auth.schemas.js';

const eachOnce = (lines: { lineId: string }[]) =>
  unique(lines.map(({ lineId }) => lineId));

export const returnListSchema = z.object({
  /** Part of an order or return number, or of a phone number. */
  q: search,
  status: optional(z.enum(ReturnStatus)),
  sort: sortBy('created'),
  ...paging,
});

export const returnCreateSchema = z
  .object({
    orderId: id,
    kind: z.enum(ReturnKind),
    note: multiline(0, 500),
    lines: z
      .array(
        z.object({
          lineId: id,
          qty: z.int().min(1).max(1000),
          /** An id of the list "return-reasons". */
          reason: id,
          newSkuId: id.optional(),
        }),
      )
      .min(1)
      .max(50)
      .refine(eachOnce),
  })
  .refine(
    ({ kind, lines }) =>
      lines.every(({ newSkuId }) => !newSkuId === (kind === 'return')),
    { path: ['lines'] },
  );

export const receiveSchema = z.object({
  lines: z
    .array(z.object({ lineId: id, restock: z.boolean() }))
    .max(50)
    .refine(eachOnce),
  version,
});
export const returnCancelSchema = z.object({ reason: line(1, 200), version });

export const refundSchema = z
  .object({
    amount: someAmount,
    method: z.enum(RefundMethod),
    /** The bKash or Nagad number the money goes to. */
    number: bdPhone.nullable(),
    version,
  })
  .refine(({ method, number }) => method === 'cash' || number !== null, {
    path: ['number'],
  });
export const decisionSchema = z
  .object({ approve: z.boolean(), reason: line(0, 200), version })
  .refine(({ approve, reason }) => approve || reason !== '', {
    path: ['reason'],
  });
export const refundPaidSchema = z.object({ reference: line(0, 100), version });

export type ReturnList = z.output<typeof returnListSchema>;
export type ReturnCreate = z.output<typeof returnCreateSchema>;
export type Receive = z.output<typeof receiveSchema>;
export type ReturnCancel = z.output<typeof returnCancelSchema>;
export type RefundInput = z.output<typeof refundSchema>;
export type Decision = z.output<typeof decisionSchema>;
export type RefundPaid = z.output<typeof refundPaidSchema>;
