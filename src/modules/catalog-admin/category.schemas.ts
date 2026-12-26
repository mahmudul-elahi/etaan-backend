import { z } from 'zod';
import { categoryPathSchema, slugSchema } from '../../core/store-api/slug.js';

const text = {
  name: z.string().trim().min(1).max(60),
  description: z.string().trim().max(1000),
  seoTitle: z.string().trim().max(60),
  seoDescription: z.string().trim().max(160),
  /** For shared links. Left out: as it is. */
  image: z
    .object({
      mediaId: z.string().regex(/^med_[0-9a-f]{32}$/),
      alt: z.string().trim().max(200),
    })
    .nullable()
    .optional(),
};
// The console itself lives at /admin.
const slug = slugSchema.refine((value) => value !== 'admin');

export const categoryCreateSchema = z.object({
  ...text,
  slug,
  parentId: categoryPathSchema,
  sizeSet: z.string().min(1).max(40),
});
export const categoryUpdateSchema = z.object({
  ...text,
  slug,
  hidden: z.boolean(),
  version: z.int().positive(),
});
export const categoryMoveSchema = z.object({
  id: categoryPathSchema,
  direction: z.enum(['up', 'down']),
});

export type CategoryCreate = z.output<typeof categoryCreateSchema>;
export type CategoryUpdate = z.output<typeof categoryUpdateSchema>;
export type CategoryMove = z.output<typeof categoryMoveSchema>;
