import { z } from 'zod';
import { id, line, unique, version } from '../../core/store-api/fields.js';

const swatch = z.string().regex(/^#[0-9a-fA-F]{6}$/);
/** "XL", "2-3Y", "28.5", "One size". Smallest first. */
const sizes = z
  .array(
    z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9][A-Za-z0-9 ./+-]{0,19}$/),
  )
  .min(1)
  .max(20)
  .refine((list) =>
    // As they look in a SKU's id, and in any case.
    unique(list.map((size) => size.toLowerCase().replace(/[^a-z0-9_-]/g, '_'))),
  );
const name = line(1, 40);

export const listSchema = z.object({
  version,
  items: z
    .array(
      z.object({
        /** Null: a new one. */
        id: id.nullable(),
        name,
        hidden: z.boolean(),
        /** Colours only. */
        swatch: swatch.optional(),
        /** Size sets only. */
        sizes: sizes.optional(),
      }),
    )
    .min(1)
    .max(80)
    .refine((items) => unique(items.flatMap((item) => item.id ?? []))),
});
export const entryCreateSchema = z.object({
  name,
  swatch: swatch.optional(),
  sizes: sizes.optional(),
});

export type ListInput = z.output<typeof listSchema>;
export type EntryCreate = z.output<typeof entryCreateSchema>;
