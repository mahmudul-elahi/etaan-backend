import { z } from 'zod';

/** The body Nest sends for an HttpException; used to document error responses. */
export const errorResponseSchema = z.object({
  statusCode: z.number().int().meta({ example: 401 }),
  message: z
    .union([z.string(), z.array(z.string())])
    .meta({ example: 'Invalid or expired code' }),
  error: z.string().optional().meta({ example: 'Unauthorized' }),
});
