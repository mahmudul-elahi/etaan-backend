import { z } from 'zod';
import {
  pageArgs,
  paginated,
  paginationQuery,
  sortQuery,
} from '@src/core/pagination/pagination.js';

describe('pagination helpers', () => {
  const schema = z.object({
    ...paginationQuery({ defaultLimit: 10, maxLimit: 50 }),
    ...sortQuery(['createdAt', 'name'], 'createdAt'),
  });

  it('applies defaults and coerces query strings', () => {
    expect(schema.parse({})).toEqual({
      page: 1,
      limit: 10,
      sortBy: 'createdAt',
      sortOrder: 'desc',
    });
    expect(
      schema.parse({
        page: '3',
        limit: '50',
        sortBy: 'name',
        sortOrder: 'asc',
      }),
    ).toMatchObject({
      page: 3,
      limit: 50,
    });
  });

  it('refuses a limit over the maximum and unknown sort fields', () => {
    expect(schema.safeParse({ limit: '51' }).success).toBe(false);
    expect(schema.safeParse({ sortBy: 'passwordHash' }).success).toBe(false);
    expect(schema.safeParse({ page: '0' }).success).toBe(false);
  });

  it('turns a page into skip / take', () => {
    expect(pageArgs({ page: 3, limit: 20 })).toEqual({ skip: 40, take: 20 });
  });

  it('describes the page', () => {
    expect(paginated(['a', 'b'], 45, { page: 2, limit: 20 })).toEqual({
      items: ['a', 'b'],
      meta: {
        total: 45,
        page: 2,
        limit: 20,
        totalPages: 3,
        hasNextPage: true,
        hasPrevPage: true,
      },
    });
    expect(paginated([], 0, { page: 1, limit: 20 }).meta).toMatchObject({
      totalPages: 1,
      hasNextPage: false,
      hasPrevPage: false,
    });
  });
});
