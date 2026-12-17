import { z } from 'zod';
import { identifierSchema } from '../../../core/identifier/identifier.js';
import { OTP_LENGTH } from '../otp/otp.constants.js';

export const sendOtpSchema = z.object({ identifier: identifierSchema });
export type SendOtpDto = z.infer<typeof sendOtpSchema>;

export const verifyOtpSchema = z.object({
  identifier: identifierSchema,
  code: z
    .string()
    .trim()
    .regex(
      new RegExp(`^\\d{${OTP_LENGTH}}$`),
      `The code is ${OTP_LENGTH} digits`,
    )
    .meta({ description: 'The code that was sent', example: '123456' }),
});
export type VerifyOtpDto = z.infer<typeof verifyOtpSchema>;

export const refreshTokenSchema = z.object({
  refreshToken: z.string().min(1).max(512),
});
export type RefreshTokenDto = z.infer<typeof refreshTokenSchema>;
