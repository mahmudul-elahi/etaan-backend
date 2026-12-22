import { z } from 'zod';
import type { Identifier } from '../../core/identifier/identifier.js';

/** A Bangladeshi mobile number. */
export const bdPhone = z.string().regex(/^\+8801[3-9]\d{8}$/);

/** What the storefront calls an address: `{ channel: 'sms', phone }` or `{ channel: 'email', email }`. */
const sms = {
  channel: z.literal('sms'),
  phone: bdPhone,
};
const email = {
  channel: z.literal('email'),
  email: z.email().max(254),
};
export const otpCode = z.string().regex(/^\d{6}$/);
const code = otpCode;
const remember = z.boolean().default(true);
const purpose = z.literal('login');

export const contactSchema = z.discriminatedUnion('channel', [
  z.object(sms),
  z.object(email),
]);
export const contactCodeSchema = z.discriminatedUnion('channel', [
  z.object({ ...sms, code }),
  z.object({ ...email, code }),
]);
export const otpSendSchema = z.discriminatedUnion('channel', [
  z.object({ ...sms, purpose }),
  z.object({ ...email, purpose }),
]);
export const otpVerifySchema = z.discriminatedUnion('channel', [
  z.object({ ...sms, code, remember }),
  z.object({ ...email, code, remember }),
]);

/** Browsers send theirs in a cookie. */
export const refreshSchema = z.object({
  refreshToken: z.string().min(1).max(2048).optional(),
});
export const logoutSchema = z.object({
  refreshToken: z.string().min(1).max(2048).optional(),
  reason: z.enum(['user', 'expired']),
});

/** Letters of any language, starting with one, plus space, dot, hyphen and apostrophe. */
export const personName = z
  .string()
  .trim()
  .min(1)
  .max(50)
  .regex(/^[\p{L}\p{M}][\p{L}\p{M} .'-]*$/u);
export const profileSchema = z.object({
  firstName: personName,
  lastName: personName,
});

export type Contact = z.output<typeof contactSchema>;
export type ContactCode = z.output<typeof contactCodeSchema>;
export type OtpVerify = z.output<typeof otpVerifySchema>;
export type Profile = z.output<typeof profileSchema>;

export const toIdentifier = (contact: Contact): Identifier =>
  contact.channel === 'sms'
    ? { type: 'phone', value: contact.phone }
    : { type: 'email', value: contact.email.toLowerCase() };
