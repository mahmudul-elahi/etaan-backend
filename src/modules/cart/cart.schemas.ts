import { z } from 'zod';
import { MAX_PER_LINE } from '../catalog/sku.js';

const qty = z.int().min(1).max(MAX_PER_LINE);

export const addItemSchema = z.object({
  skuId: z.string().regex(/^[A-Za-z0-9_-]{1,120}$/),
  qty,
});
export const setQtySchema = z.object({ qty });

export type AddItem = z.output<typeof addItemSchema>;
export type SetQty = z.output<typeof setQtySchema>;
