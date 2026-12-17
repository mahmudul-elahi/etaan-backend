import { z } from 'zod';
import { userResponseSchema } from '../../users/dto/user.schemas.js';

export const sendOtpResponseSchema = z.object({
  message: z.string().meta({ example: 'Code sent' }),
  expiresIn: z.number().int().meta({ description: 'Seconds until the code expires', example: 300 }),
});

export const tokenPairSchema = z.object({
  accessToken: z.string().meta({ description: 'Send as `Authorization: Bearer <accessToken>`' }),
  expiresIn: z.number().int().meta({ description: 'Seconds until the access token expires', example: 900 }),
  refreshToken: z.string().meta({ description: 'Single use: exchange at /auth/refresh for a new pair' }),
});

export const signInResponseSchema = tokenPairSchema.extend({
  user: userResponseSchema,
  isNewUser: z.boolean().meta({ description: 'True when this sign-in created the account' }),
});
