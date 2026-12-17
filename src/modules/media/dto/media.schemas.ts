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

/** A yes/no query parameter: ?force=true. */
const flag = z.stringbool().default(false);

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

export const deleteFolderQuerySchema = z.object({
  recursive: flag.meta({
    description: 'Also delete everything inside: subfolders and their files',
  }),
  force: flag.meta({
    description: 'With recursive: delete files that are in use too',
  }),
});
export type DeleteFolderQuery = z.output<typeof deleteFolderQuerySchema>;

export type FolderTreeNode = {
  id: string;
  name: string;
  fileCount: number;
  children: FolderTreeNode[];
};
export const folderTreeNodeSchema: z.ZodType<FolderTreeNode> = z.lazy(() =>
  z.object({
    id: z.uuid(),
    name: z.string(),
    fileCount: z.number().int(),
    children: z.array(folderTreeNodeSchema),
  }),
);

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
export const mediaStatusSchema = z
  .enum(['PROCESSING', 'READY', 'FAILED'])
  .meta({
    description:
      'Videos are PROCESSING while their poster is made and they are compressed',
  });

export const listFilesQuerySchema = z.object({
  folderId: folderRef.optional().meta({
    description:
      'Only this folder (`root` for the top level). Omit for all folders.',
  }),
  kind: mediaKindSchema.optional(),
  status: mediaStatusSchema.optional(),
  search: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .meta({ description: 'Part of the file name or alt text' }),
  sort: z.enum(['createdAt', 'name', 'size']).default('createdAt'),
  order: z.enum(['asc', 'desc']).default('desc'),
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
    altText: z.string().trim().max(500).nullable().optional().meta({
      description:
        'Describes the image for screen readers and search engines; null clears it',
    }),
    caption: z
      .string()
      .trim()
      .max(1000)
      .nullable()
      .optional()
      .meta({ description: 'null clears it' }),
    folderId: folderRef
      .optional()
      .meta({ description: 'Move into this folder; `root` for the top level' }),
  })
  .refine(
    (body) => Object.values(body).some((value) => value !== undefined),
    'Send at least one of name, altText, caption, folderId',
  );
export type UpdateFileDto = z.output<typeof updateFileSchema>;

const fileIds = z
  .array(z.uuid())
  .min(1)
  .max(100)
  .meta({ description: 'Up to 100 file ids' });

export const bulkMoveSchema = z.object({
  ids: fileIds,
  folderId: folderRef,
});
export type BulkMoveDto = z.output<typeof bulkMoveSchema>;

export const bulkDeleteSchema = z.object({
  ids: fileIds,
  force: z
    .boolean()
    .default(false)
    .meta({ description: 'Delete files that are in use too' }),
});
export type BulkDeleteDto = z.output<typeof bulkDeleteSchema>;

export const deleteFileQuerySchema = z.object({
  force: flag.meta({ description: 'Delete even if the file is in use' }),
});
export type DeleteFileQuery = z.output<typeof deleteFileQuerySchema>;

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
  durationSeconds: z
    .number()
    .nullable()
    .meta({ description: 'Videos and audio' }),
  altText: z.string().nullable(),
  caption: z.string().nullable(),
  status: mediaStatusSchema,
  url: z
    .url()
    .meta({ description: 'For videos, changes once compression finishes' }),
  thumbnailUrl: z.url().nullable().meta({
    description: 'Small WebP preview; images, and videos once processed',
  }),
  posterUrl: z
    .url()
    .nullable()
    .meta({ description: 'Full-size frame for video players; videos only' }),
  usageCount: z
    .number()
    .int()
    .meta({ description: 'How many places use this file' }),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const filePageResponseSchema = z.object({
  items: z.array(fileResponseSchema),
  total: z.number().int(),
  page: z.number().int(),
  limit: z.number().int(),
});

export const uploadResponseSchema = z.array(
  fileResponseSchema.extend({
    duplicate: z.boolean().meta({
      description:
        'True when the same file was already in the library: this is that file, and nothing new was stored',
    }),
  }),
);

export const fileDetailResponseSchema = fileResponseSchema.extend({
  usages: z.array(
    z.object({
      entityType: z.string(),
      entityId: z.string(),
      field: z.string(),
    }),
  ),
});

const kindStats = z.object({ count: z.number().int(), size: z.number().int() });
export const statsResponseSchema = z.object({
  files: z.number().int(),
  folders: z.number().int(),
  totalSize: z.number().int().meta({ description: 'Bytes stored' }),
  totalOriginalSize: z.number().int().meta({ description: 'Bytes uploaded' }),
  savedSize: z
    .number()
    .int()
    .meta({ description: 'Bytes saved by optimizing' }),
  byKind: z.object({
    IMAGE: kindStats,
    VIDEO: kindStats,
    AUDIO: kindStats,
    DOCUMENT: kindStats,
    OTHER: kindStats,
  }),
});
