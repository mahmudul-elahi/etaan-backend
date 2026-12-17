import { z } from 'zod';
import {
  paginationQuery,
  searchQuery,
  sortQuery,
} from '../../../core/pagination/pagination.js';

export const userResponseSchema = z.object({
  id: z.uuid(),
  email: z.email().nullable().meta({ example: 'rahim@example.com' }),
  phone: z.string().nullable().meta({ example: '+8801712345678' }),
  role: z.enum(['USER', 'ADMIN']),
  createdAt: z.iso.datetime(),
});

export const listUsersQuerySchema = z.object({
  role: z.enum(['USER', 'ADMIN']).optional(),
  search: searchQuery('Part of the email or phone number'),
  ...sortQuery(['createdAt', 'email', 'phone'], 'createdAt'),
  ...paginationQuery(),
});
export type ListUsersQuery = z.output<typeof listUsersQuerySchema>;
