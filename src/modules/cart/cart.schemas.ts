import { z } from 'zod';
import { MAX_PER_LINE } from '../catalog/sku.js';

const qty = z.int().min(1).max(MAX_PER_LINE);

export const addItemSchema = z.object({
  skuId: z.string().regex(/^[A-Za-z0-9_-]{1,120}$/),
  qty,
});
export const setQtySchema = z.object({ qty });

/** Anything can be typed; what is no code is a wrong one. */
export const codeSchema = z.object({ code: z.string().trim().min(1).max(40) });

export type AddItem = z.output<typeof addItemSchema>;
export type SetQty = z.output<typeof setQtySchema>;
