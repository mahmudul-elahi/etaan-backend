import { z } from 'zod';
import { email, line, unique, version } from '../../core/store-api/fields.js';
import { StaffTheme } from '../../generated/prisma/enums.js';
import { isCommonPassword } from './common-passwords.js';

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

/** 12 to 128 characters, and not one that everybody tries first. */
const newPassword = z
  .string()
  .min(12)
  .max(128)
  .refine((password) => !isCommonPassword(password));

const role = z.string().min(1).max(80);
export const staffCreateSchema = z.object({
  name: line(1, 100),
  email,
  role,
});
export const staffUpdateSchema = z.object({
  name: line(1, 100),
  role,
  active: z.boolean(),
  version,
});
export const acceptInviteSchema = z.object({
  token: z.string().min(16).max(128),
  password: newPassword,
});

export const roleCreateSchema = z.object({ name: line(1, 40), from: role });
export const roleUpdateSchema = z.object({
  name: line(1, 40),
  permissions: z.array(z.string().max(40)).max(200).refine(unique),
  version,
});

export const ownNameSchema = z.object({ name: line(1, 100) });
export const ownPasswordSchema = z.object({
  current: z.string().min(1).max(200),
  password: newPassword,
});

export type StaffCreate = z.output<typeof staffCreateSchema>;
export type StaffUpdate = z.output<typeof staffUpdateSchema>;
export type AcceptInvite = z.output<typeof acceptInviteSchema>;
export type RoleCreate = z.output<typeof roleCreateSchema>;
export type RoleUpdate = z.output<typeof roleUpdateSchema>;
export type OwnPassword = z.output<typeof ownPasswordSchema>;
export type StaffLogin = z.output<typeof staffLoginSchema>;
export type StaffVerify = z.output<typeof staffVerifySchema>;
export type AuditQuery = z.output<typeof auditQuerySchema>;
