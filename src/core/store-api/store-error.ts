import { HttpException } from '@nestjs/common';

interface StoreErrorOptions {
  /** Which fields are wrong: `{ slug: ['invalid'] }`. */
  fieldErrors?: Record<string, string[]>;
  /** Seconds until it is worth trying again (sent as Retry-After). */
  retryAfter?: number;
  /** What the client needs to explain it: the least amount for a code, the products in the way. */
  meta?: Record<string, unknown>;
}

/**
 * An error of the storefront contract. The storefront branches on `code`, so codes are part of
 * the API; `message` is for developers and logs.
 */
export class StoreError extends HttpException {
  constructor(
    status: number,
    readonly code: string,
    message: string,
    options: StoreErrorOptions = {},
  ) {
    super({ statusCode: status, message, code, ...options }, status);
  }
}

export const notFound = (message: string) =>
  new StoreError(404, 'NOT_FOUND', message);

/** One field holds a value that isn't on offer (an unknown colour, a category that isn't there). */
export const badChoice = (field: string) =>
  new StoreError(422, 'VALIDATION_FAILED', 'Check the highlighted field.', {
    fieldErrors: { [field]: ['invalid'] },
  });

export const unauthenticated = (message = 'Not signed in.') =>
  new StoreError(401, 'UNAUTHENTICATED', message);

export const rateLimited = (retryAfter: number) =>
  new StoreError(429, 'RATE_LIMITED', 'Too many requests. Try again later.', {
    retryAfter,
  });

/** Something the shop can't work without is missing or broken on this side. */
export const unavailable = (message: string) =>
  new StoreError(503, 'UNAVAILABLE', message);

/** A request that clashes with how things are now; `code` says how. */
export const conflict = (
  code: string,
  message: string,
  meta?: Record<string, unknown>,
) => new StoreError(409, code, message, meta && { meta });

/** A request that is well formed and still can't be done; `code` says why. */
export const refused = (
  code: string,
  message: string,
  meta?: Record<string, unknown>,
) => new StoreError(422, code, message, meta && { meta });

export const forbidden = () => new StoreError(403, 'FORBIDDEN', 'Forbidden.');

export const versionConflict = (what: string) =>
  conflict('VERSION_CONFLICT', `This ${what} was changed by someone else.`);
