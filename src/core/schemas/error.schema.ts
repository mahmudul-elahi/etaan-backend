import { z } from 'zod';

/** The body of every error response (AllExceptionsFilter); used to document them. */
export const errorResponseSchema = z.object({
  success: z.literal(false),
  statusCode: z.number().int().meta({ example: 401 }),
  message: z
    .union([z.string(), z.array(z.string())])
    .meta({ example: 'Invalid or expired code' }),
  code: z
    .string()
    .optional()
    .meta({ description: 'Machine-readable reason, on some errors' }),
  path: z.string().meta({ example: '/api/v1/auth/otp/verify' }),
  requestId: z
    .string()
    .nullable()
    .meta({
      description:
        'Also in the X-Request-Id header; quote it when reporting a problem',
    }),
  timestamp: z.iso.datetime(),
});
