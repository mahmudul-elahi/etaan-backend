import { z } from 'zod';

const bytes = (min: number) =>
  z.string().refine((value) => Buffer.byteLength(value) >= min, {
    message: `must be at least ${min} bytes (generate one with: openssl rand -base64 32)`,
  });

/** An optional setting; an empty value (KEY="") counts as unset. */
const optionalString = z
  .string()
  .trim()
  .optional()
  .transform((value) => value || undefined);

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(3000),
    DATABASE_URL: z.string().min(1),
    /** Signs access tokens (HS256). */
    JWT_SECRET: bytes(32),
    /** Keys the HMAC that one-time codes are stored under. */
    OTP_SECRET: bytes(32),
    /** Comma-separated emails / phone numbers promoted to admin at startup. */
    ADMIN_IDENTIFIERS: z.string().default(''),
    /** Alpha Net SMS (sms.net.bd) API key. Without it, SMS are only logged (refused in production). */
    ALPHA_SMS_API_KEY: optionalString,
    /** Approved Alpha sender ID (masking). Optional. */
    ALPHA_SMS_SENDER_ID: optionalString,
    /** Serve Swagger UI at /docs. Defaults to on outside production. */
    SWAGGER_ENABLED: z.stringbool().optional(),
  })
  .transform((env) => ({ ...env, SWAGGER_ENABLED: env.SWAGGER_ENABLED ?? env.NODE_ENV !== 'production' }));

export type Env = z.infer<typeof envSchema>;

export function validateEnv(config: Record<string, unknown>): Env {
  const result = envSchema.safeParse(config);
  if (!result.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
