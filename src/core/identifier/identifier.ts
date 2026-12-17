import { z } from 'zod';

export type Identifier =
  { type: 'email'; value: string } | { type: 'phone'; value: string };

/** Country calling code assumed for numbers written without one (Bangladesh). */
export const DEFAULT_COUNTRY_CODE = '880';

const emailSchema = z.email();
/** E.164: +, country code, number; 8 to 15 digits in all. */
const E164 = /^\+[1-9]\d{7,14}$/;
/** Bangladeshi mobile numbers: +880 1[3-9] and 8 more digits. */
const BD_MOBILE = /^\+8801[3-9]\d{8}$/;

/** Converts the ways people write a phone number to E.164, assuming +880 when no country code is given. */
export function normalizePhone(input: string): string | null {
  let phone = input.replace(/[\s\-().]/g, '');
  if (phone.startsWith('00'))
    phone = `+${phone.slice(2)}`; // 00880... (international dialling prefix)
  else if (phone.startsWith(DEFAULT_COUNTRY_CODE))
    phone = `+${phone}`; // 8801712345678
  else if (phone.startsWith('0'))
    phone = `+${DEFAULT_COUNTRY_CODE}${phone.slice(1)}`; // 01712345678
  else if (/^1\d{9}$/.test(phone)) phone = `+${DEFAULT_COUNTRY_CODE}${phone}`; // 1712345678

  if (!E164.test(phone)) return null;
  if (phone.startsWith(`+${DEFAULT_COUNTRY_CODE}`) && !BD_MOBILE.test(phone))
    return null;
  return phone;
}

/**
 * An email (lowercased) or a phone number (E.164).
 * "01712-345678", "+880 1712 345678" and "8801712345678" all become "+8801712345678".
 * Null when it is neither.
 */
export function parseIdentifier(input: string): Identifier | null {
  const raw = input.trim();
  if (raw.includes('@')) {
    const email = raw.toLowerCase();
    return emailSchema.safeParse(email).success
      ? { type: 'email', value: email }
      : null;
  }
  const phone = normalizePhone(raw);
  return phone ? { type: 'phone', value: phone } : null;
}

/** A request field holding an email or a phone number, parsed into an `Identifier`. */
export const identifierSchema = z
  .string()
  .max(254)
  .meta({
    description:
      'Email address or phone number. Numbers without a country code are taken as Bangladeshi (+880).',
    example: '01712345678',
  })
  .transform((value, ctx) => {
    const identifier = parseIdentifier(value);
    if (!identifier) {
      ctx.addIssue({
        code: 'custom',
        message: 'Enter a valid email or mobile number, e.g. 01712345678',
      });
      return z.NEVER;
    }
    return identifier;
  });
