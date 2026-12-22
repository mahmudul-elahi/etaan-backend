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

/** An optional yes/no setting; an empty value counts as unset. */
const optionalBool = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.stringbool().optional(),
);

const envSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    PORT: z.coerce.number().int().positive().default(3000),
    /**
     * What this process runs: `all` (HTTP API and queue workers, the default), `api` (HTTP only,
     * when workers run apart) or `worker` (set by `node dist/worker.js`; no HTTP).
     */
    APP_ROLE: z.enum(['all', 'api', 'worker']).default('all'),
    /**
     * Run the scheduled tasks (cache refresh when a sale starts, forgotten messages, cleaning up)
     * where workers run. The e2e tests turn them off: they share the dev database.
     */
    UPKEEP_ENABLED: z.stringbool().default(true),
    /** Log one line per HTTP request (method, path, status, time, request id). */
    REQUEST_LOGGING: z.stringbool().default(true),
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
    /**
     * Behind a reverse proxy (nginx), which proxy addresses to trust for the client's real IP,
     * Express-style: e.g. "loopback,uniquelocal". Empty: none (direct connections). Rate limits are per IP,
     * so without it every visitor behind the proxy shares one limit.
     */
    TRUST_PROXY: optionalString,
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
    OTP_TTL_SECONDS: count.default(600),
    /** Wrong guesses allowed per code. */
    OTP_MAX_ATTEMPTS: count.default(5),
    /** Wait between two codes for the same email / phone. */
    OTP_RESEND_COOLDOWN_SECONDS: count.default(60),
    /** Codes per email / phone per hour (caps SMS cost). */
    OTP_MAX_PER_HOUR: count.default(5),
    /**
     * SMS per day over all customers: codes and order messages together. Limits per IP
     * can't stop someone with many addresses from running up the SMS bill; this does.
     */
    SMS_PER_DAY: count.default(1000),
    /** Codes the storefront may send by email per day, over all customers. */
    OTP_EMAIL_PER_DAY: count.default(5000),

    // ---- Storefront ----
    /** The storefront's address, e.g. https://etaan.com. With REVALIDATE_SECRET: catalogue changes refresh its cache. */
    STOREFRONT_URL: optionalString,
    /** Signs the cache refresh calls; the storefront has the same value. */
    REVALIDATE_SECRET: optionalString,
    /**
     * What the storefront's server sends as `X-Storefront-Key` with every request (/api, but not /api/v1); it has
     * the same value. Requests without one then count as a browser's and use its cookies. Until it
     * is set, everyone counts as the storefront's server.
     */
    STOREFRONT_API_KEY: optionalString,
    /**
     * The shop's addresses as browsers see them, comma-separated: changes a browser asks for have
     * to come from one of these. Default: STOREFRONT_URL, and http://localhost:3000 outside production.
     */
    STOREFRONT_ORIGINS: list,
    /** Addresses the staff console may be used from, comma-separated. Empty: any. */
    ADMIN_IP_ALLOWLIST: list,
    /** false: no new orders; everything else keeps working. */
    ORDERS_OPEN: z.stringbool().default(true),
    /** Who in the shop is emailed about new orders and a nearly used SMS budget, comma-separated. */
    SHOP_EMAILS: list.pipe(z.array(z.email())),
    /** Development only: a code every staff member may use instead of their authenticator app. */
    STAFF_DEV_CODE: optionalString,

    // ---- Rate limits, per IP address per minute, on the sign-in routes ----
    RATE_LIMIT_PER_MINUTE: count.default(60),
    OTP_SEND_PER_MINUTE: count.default(5),
    OTP_VERIFY_PER_MINUTE: count.default(10),

    // ---- Redis: rate limits, cache, locks, idempotency keys and queues ----
    REDIS_HOST: z.string().default('localhost'),
    REDIS_PORT: z.coerce.number().int().positive().default(6379),
    REDIS_PASSWORD: optionalString,
    /** Starts every key this app writes, so several apps (or test runs) can share one Redis. */
    REDIS_KEY_PREFIX: z.string().default('etaan:'),
    /** Default lifetime of cached values, in seconds. */
    CACHE_TTL_SECONDS: count.default(60),

    // ---- Email (SMTP). Without SMTP_HOST, emails are printed to the log outside production. ----
    SMTP_HOST: optionalString,
    SMTP_PORT: z.coerce.number().int().positive().default(587),
    /** TLS from the start (port 465). Default: on for port 465, otherwise STARTTLS when offered. */
    SMTP_SECURE: optionalBool,
    SMTP_USER: optionalString,
    SMTP_PASS: optionalString,
    /** The sender, e.g. "Etaan <no-reply@etaan.com>". */
    SMTP_FROM: z.string().default('Etaan <no-reply@etaan.local>'),

    // ---- Media library ----
    /** Where uploads are stored: a local folder, or an S3-compatible bucket (AWS S3, Cloudflare R2, MinIO). */
    MEDIA_DISK: z.enum(['local', 's3']).default('local'),
    /** The folder for MEDIA_DISK=local, relative to the project. */
    MEDIA_LOCAL_ROOT: z.string().default('storage/media'),
    /**
     * Base URL that file URLs in API responses start with. Default: this API's own
     * /api/v1/public/media route. Set it to a CDN or public bucket URL to serve files from there.
     */
    MEDIA_PUBLIC_URL: optionalString,
    /**
     * Staff browsers put product photos in the bucket themselves (needs MEDIA_DISK=s3, a bucket that
     * browsers reach over https, and CORS for PUT from the storefront). Otherwise the photos come
     * through the storefront's server.
     */
    MEDIA_DIRECT_UPLOAD: z.stringbool().default(false),
    /** Largest file accepted, in megabytes. */
    MEDIA_MAX_FILE_MB: count.default(100),
    /** Files per upload request. */
    MEDIA_MAX_FILES_PER_UPLOAD: count.default(20),
    /** Images are shrunk to fit this many pixels on their longest side (never enlarged). */
    MEDIA_IMAGE_MAX_SIZE: count.default(2560),
    /** WebP quality, 1-100. */
    MEDIA_IMAGE_QUALITY: count.max(100).default(80),
    /** Longest side of image thumbnails, in pixels. */
    MEDIA_THUMBNAIL_SIZE: count.default(400),

    /** Make a poster image for each video, in the background (needs ffmpeg). */
    MEDIA_VIDEO_PROCESSING: z.stringbool().default(true),
    /** Also re-encode videos to H.264 MP4, keeping the result only when it is smaller. */
    MEDIA_VIDEO_COMPRESS: z.stringbool().default(true),
    /** Compressed videos are shrunk to at most this height (1080 = Full HD). */
    MEDIA_VIDEO_MAX_HEIGHT: count.default(1080),
    /** H.264 quality: lower is better and bigger. 23 is high quality, 28 a good balance. */
    MEDIA_VIDEO_CRF: z.coerce.number().int().min(0).max(51).default(28),
    /** Videos processed at the same time by each worker process. */
    MEDIA_VIDEO_CONCURRENCY: count.default(1),
    FFMPEG_PATH: z.string().default('ffmpeg'),
    FFPROBE_PATH: z.string().default('ffprobe'),

    /** For MEDIA_DISK=s3. */
    S3_BUCKET: optionalString,
    /** e.g. us-east-1; `auto` for Cloudflare R2. */
    S3_REGION: optionalString,
    /** Only for S3-compatible stores: http://localhost:9000 (MinIO), https://<account>.r2.cloudflarestorage.com (R2). */
    S3_ENDPOINT: optionalString,
    S3_ACCESS_KEY_ID: optionalString,
    S3_SECRET_ACCESS_KEY: optionalString,
    /** true for MinIO and most self-hosted stores. */
    S3_FORCE_PATH_STYLE: z.stringbool().default(false),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production' && env.STAFF_DEV_CODE)
      ctx.addIssue({
        code: 'custom',
        path: ['STAFF_DEV_CODE'],
        message: 'must not be set in production',
      });
    // Whoever counts as the storefront's server can speak for any visitor.
    if (
      env.NODE_ENV === 'production' &&
      env.STOREFRONT_URL &&
      !env.STOREFRONT_API_KEY
    )
      ctx.addIssue({
        code: 'custom',
        path: ['STOREFRONT_API_KEY'],
        message: 'required in production with STOREFRONT_URL',
      });
    if (env.REVALIDATE_SECRET && Buffer.byteLength(env.REVALIDATE_SECRET) < 32)
      ctx.addIssue({
        code: 'custom',
        path: ['REVALIDATE_SECRET'],
        message: 'must be at least 32 bytes',
      });
    if (
      env.STOREFRONT_API_KEY &&
      Buffer.byteLength(env.STOREFRONT_API_KEY) < 32
    )
      ctx.addIssue({
        code: 'custom',
        path: ['STOREFRONT_API_KEY'],
        message: 'must be at least 32 bytes',
      });
    if (
      env.STOREFRONT_API_KEY &&
      env.STOREFRONT_API_KEY === env.REVALIDATE_SECRET
    )
      ctx.addIssue({
        code: 'custom',
        path: ['STOREFRONT_API_KEY'],
        message: 'must differ from REVALIDATE_SECRET',
      });
    if (env.MEDIA_DIRECT_UPLOAD && env.MEDIA_DISK !== 's3')
      ctx.addIssue({
        code: 'custom',
        path: ['MEDIA_DIRECT_UPLOAD'],
        message: 'needs MEDIA_DISK=s3',
      });
    if (env.MEDIA_DISK !== 's3') return;
    for (const key of [
      'S3_BUCKET',
      'S3_ACCESS_KEY_ID',
      'S3_SECRET_ACCESS_KEY',
    ] as const) {
      if (!env[key])
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: 'required when MEDIA_DISK=s3',
        });
    }
  })
  .transform((env) => ({
    ...env,
    SWAGGER_ENABLED: env.SWAGGER_ENABLED ?? env.NODE_ENV !== 'production',
    STOREFRONT_ORIGINS: (env.STOREFRONT_ORIGINS.length > 0
      ? env.STOREFRONT_ORIGINS
      : [
          env.STOREFRONT_URL ?? '',
          env.NODE_ENV === 'production' ? '' : 'http://localhost:3000',
        ]
    ).flatMap((url) => (URL.canParse(url) ? [new URL(url).origin] : [])),
    SMTP_SECURE: env.SMTP_SECURE ?? env.SMTP_PORT === 465,
    MEDIA_PUBLIC_URL: (
      env.MEDIA_PUBLIC_URL ?? `http://localhost:${env.PORT}/api/v1/public/media`
    ).replace(/\/+$/, ''),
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
