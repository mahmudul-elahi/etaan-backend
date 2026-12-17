import { z } from 'zod';

export const userResponseSchema = z.object({
  id: z.uuid(),
  email: z.email().nullable().meta({ example: 'rahim@example.com' }),
  phone: z.string().nullable().meta({ example: '+8801712345678' }),
  role: z.enum(['USER', 'ADMIN']),
  createdAt: z.iso.datetime(),
});
