import { z } from 'zod';

const ROOT = 'root';

/** A folder id, or `root` for the top level. Parsed to null for the top level. */
const folderRef = z
  .union([z.literal(ROOT), z.uuid()])
  .transform((value) => (value === ROOT ? null : value))
  .meta({
    description: 'Folder id, or `root` for the top level',
    example: ROOT,
  });

/** A folder name: no slashes, no control characters, at most 100 characters. */
const folderName = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine(
    // oxlint-disable-next-line no-control-regex -- refusing control characters is the point
    (value) => !/[\\/\u0000-\u001f\u007f]/.test(value),
    'A folder name cannot contain / or \\',
  )
  .meta({ example: 'Banners' });

export const idParamSchema = z.uuid();

// ---- Folders ----

export const listFoldersQuerySchema = z.object({
  parentId: folderRef.default(ROOT),
});
export type ListFoldersQuery = z.output<typeof listFoldersQuerySchema>;

export const createFolderSchema = z.object({
  name: folderName,
  parentId: folderRef.optional().meta({
    description: 'Parent folder id; omit or `root` for the top level',
  }),
});
export type CreateFolderDto = z.output<typeof createFolderSchema>;

export const updateFolderSchema = z
  .object({
    name: folderName.optional(),
    parentId: folderRef
      .optional()
      .meta({ description: 'Move into this folder; `root` for the top level' }),
  })
  .refine(
    (body) => body.name !== undefined || body.parentId !== undefined,
    'Send a name or a parentId',
  );
export type UpdateFolderDto = z.output<typeof updateFolderSchema>;

export const folderResponseSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  parentId: z.uuid().nullable(),
  fileCount: z.number().int(),
  folderCount: z.number().int(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const folderDetailResponseSchema = folderResponseSchema.extend({
  path: z.array(z.object({ id: z.uuid(), name: z.string() })).meta({
    description:
      'Breadcrumb from the top level down to this folder, this folder included',
  }),
});

// ---- Files ----

export const mediaKindSchema = z.enum([
  'IMAGE',
  'VIDEO',
  'AUDIO',
  'DOCUMENT',
  'OTHER',
]);

export const listFilesQuerySchema = z.object({
  folderId: folderRef.optional().meta({
    description:
      'Only this folder (`root` for the top level). Omit for all folders.',
  }),
  kind: mediaKindSchema.optional(),
  search: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .meta({ description: 'Part of the file name' }),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export type ListFilesQuery = z.output<typeof listFilesQuerySchema>;

/** The text fields sent with an upload (multipart/form-data). */
export const uploadBodySchema = z.object({
  // Form fields can't be left out as easily as JSON keys: an empty field means the top level too.
  folderId: z.preprocess(
    (value) => (value === '' ? undefined : value),
    folderRef.optional(),
  ),
});

export const updateFileSchema = z
  .object({
    name: z.string().trim().min(1).max(255).optional(),
    folderId: folderRef
      .optional()
      .meta({ description: 'Move into this folder; `root` for the top level' }),
  })
  .refine(
    (body) => body.name !== undefined || body.folderId !== undefined,
    'Send a name or a folderId',
  );
export type UpdateFileDto = z.output<typeof updateFileSchema>;

export const fileResponseSchema = z.object({
  id: z.uuid(),
  name: z.string().meta({ example: 'summer-banner.webp' }),
  folderId: z.uuid().nullable(),
  kind: mediaKindSchema,
  contentType: z.string().meta({ example: 'image/webp' }),
  size: z.number().int().meta({ description: 'Bytes stored' }),
  originalSize: z
    .number()
    .int()
    .meta({ description: 'Bytes uploaded, before optimizing' }),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  url: z.url(),
  thumbnailUrl: z
    .url()
    .nullable()
    .meta({ description: 'Small WebP preview; images only' }),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const filePageResponseSchema = z.object({
  items: z.array(fileResponseSchema),
  total: z.number().int(),
  page: z.number().int(),
  limit: z.number().int(),
});
