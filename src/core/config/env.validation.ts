import { z } from 'zod';

const bytes = (min: number) =>
  z.string().refine((value) => Buffer.byteLength(value) >= min, {
    message: `must be at least ${min} bytes (generate one with: openssl rand -base64 32)`,
  });

/** A duration such as 15m, 30d or 3600s (units: ms, s, m, h, d, w). */
const duration = z
  .string()
  .regex(/^\d+(ms|s|m|h|d|w)$/, 'must be a number and a unit, e.g. 15m, 30d')
  .transform(
    (value) => value as `${number}${'ms' | 's' | 'm' | 'h' | 'd' | 'w'}`,
  );

/** A whole number of at least 1. */
const count = z.coerce.number().int().positive();

/** A comma-separated list; empty entries are dropped. */
const list = z
  .string()
  .default('')
  .transform((value) =>
    value
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean),
  );

/** An optional setting; an empty value (KEY="") counts as unset. */
const optionalString = z
  .string()
  .trim()
  .optional()
  .transform((value) => value || undefined);

const envSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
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
    /** Browser origins allowed to call the API (the dashboards), comma-separated. Empty: none. */
    CORS_ORIGINS: list,

    // ---- Sign-in tokens ----
    /** How long an access token works. */
    JWT_ACCESS_TTL: duration.default('15m'),
    /** How long an unused refresh token works. */
    JWT_REFRESH_TTL: duration.default('30d'),
    /** Longest a session lasts, however often it is refreshed; then the user signs in again. */
    JWT_SESSION_MAX_TTL: duration.default('90d'),

    // ---- One-time codes ----
    /** How long a code works. */
    OTP_TTL_SECONDS: count.default(300),
    /** Wrong guesses allowed per code. */
    OTP_MAX_ATTEMPTS: count.default(5),
    /** Wait between two codes for the same email / phone. */
    OTP_RESEND_COOLDOWN_SECONDS: count.default(60),
    /** Codes per email / phone per hour (caps SMS cost). */
    OTP_MAX_PER_HOUR: count.default(5),

    // ---- Rate limits, per IP address per minute, on the sign-in routes ----
    RATE_LIMIT_PER_MINUTE: count.default(60),
    OTP_SEND_PER_MINUTE: count.default(5),
    OTP_VERIFY_PER_MINUTE: count.default(10),
  })
  .transform((env) => ({
    ...env,
    SWAGGER_ENABLED: env.SWAGGER_ENABLED ?? env.NODE_ENV !== 'production',
  }));

export type Env = z.infer<typeof envSchema>;

let validated: Env | undefined;

export function validateEnv(config: Record<string, unknown>): Env {
  const result = envSchema.safeParse(config);
  if (!result.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(result.error)}`);
  }
  validated = result.data;
  return result.data;
}

/**
 * The validated settings, for code that runs outside dependency injection
 * (decorator options such as @Throttle limits). Everywhere else, inject ConfigService.
 */
export function env(): Env {
  if (!validated)
    throw new Error(
      'env() was called before ConfigModule validated the environment',
    );
  return validated;
}
