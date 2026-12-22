import { z } from 'zod';
import { StaffTheme } from '../../generated/prisma/enums.js';

export const staffLoginSchema = z.object({
  email: z
    .email()
    .max(254)
    .transform((email) => email.toLowerCase()),
  password: z.string().min(1).max(200),
});
/** Browsers send the challenge, and below the refresh token, in a cookie. */
export const staffVerifySchema = z.object({
  challengeId: z.string().min(16).max(128).optional(),
  /** Left out only while STAFF_TWO_STEP is off. */
  code: z
    .string()
    .regex(/^\d{6}$/)
    .optional(),
});
export const staffRefreshSchema = z.object({
  refreshToken: z.string().min(1).max(2048).optional(),
});
export const staffLogoutSchema = z.object({
  refreshToken: z.string().min(1).max(2048).optional(),
  reason: z.enum(['user', 'idle', 'expired']),
});
export const staffPreferencesSchema = z.object({ theme: z.enum(StaffTheme) });

export const auditQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  entity: z.string().max(40).optional(),
  /** One thing's history. */
  entityId: z.string().max(80).optional(),
  actor: z.string().max(80).optional(),
});

export type StaffLogin = z.output<typeof staffLoginSchema>;
export type StaffVerify = z.output<typeof staffVerifySchema>;
export type AuditQuery = z.output<typeof auditQuerySchema>;
