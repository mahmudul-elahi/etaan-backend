import { z } from 'zod';

/** The usual largest page. */
export const MAX_LIMIT = 100;

/**
 * `?page=&limit=` for a list. Spread into a list's query schema:
 * `z.object({ ...paginationQuery(), search: ... })`.
 */
export const paginationQuery = ({
  defaultLimit = 20,
  maxLimit = MAX_LIMIT,
}: { defaultLimit?: number; maxLimit?: number } = {}) => ({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(maxLimit).default(defaultLimit),
});

/**
 * `?sortBy=&sortOrder=`, accepting only the given fields. Never hand a client's
 * sort field to Prisma without a list like this.
 */
export const sortQuery = <const F extends readonly [string, ...string[]]>(
  fields: F,
  fallback: F[number],
) => ({
  sortBy: z.enum(fields).default(fallback as never),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

/** Optional `?search=`: trimmed, 1 to 100 characters. */
export const searchQuery = (description = 'Search term') =>
  z.string().trim().min(1).max(100).optional().meta({ description });

export interface PageQuery {
  page: number;
  limit: number;
}

/** Prisma's `skip` / `take` for a page. */
export const pageArgs = ({ page, limit }: PageQuery) => ({
  skip: (page - 1) * limit,
  take: limit,
});

export interface PaginationMeta {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

export interface Paginated<T> {
  items: T[];
  meta: PaginationMeta;
}

/** A page of `items` out of `total` matching rows. */
export function paginated<T>(
  items: T[],
  total: number,
  { page, limit }: PageQuery,
): Paginated<T> {
  const totalPages = Math.max(1, Math.ceil(total / limit));
  return {
    items,
    meta: {
      total,
      page,
      limit,
      totalPages,
      hasNextPage: page < totalPages,
      hasPrevPage: page > 1,
    },
  };
}

export const paginationMetaSchema = z.object({
  total: z.number().int(),
  page: z.number().int(),
  limit: z.number().int(),
  totalPages: z.number().int(),
  hasNextPage: z.boolean(),
  hasPrevPage: z.boolean(),
});

/** The response schema of a list of `item`, for @ApiOkResponse. */
export const paginatedSchema = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), meta: paginationMetaSchema });
