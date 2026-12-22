import { randomUUID } from 'node:crypto';
import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { CookieOptions, NextFunction, Request, Response } from 'express';
import { env } from '../config/env.validation.js';
import { StoreError } from './store-error.js';
import { isStaffUrl, isStoreUrl } from './store-url.js';

export const STOREFRONT_KEY_HEADER = 'x-storefront-key';

const DAY = 24 * 3_600_000;
const CART_AGE = 30 * DAY;
const CHALLENGE_AGE = 5 * 60_000;
const MAX_USER_AGENT = 300;
const CART_ID = /^[0-9a-f-]{36}$/;

/** What a sign-in hands out; SessionTokens has it. */
interface Tokens {
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: number;
  refreshExpiresAt: number;
  remember: boolean;
}

/**
 * The storefront's cookies: its pages read them too, so names and paths are part of the contract.
 * `expiry` holds only a time, and scripts may read it: that is how a page knows it has a sign-in
 * to renew. Paths are those the browser sees: the staff API is /admin/api on the shop's address.
 */
const CUSTOMER = {
  access: { name: 'at', path: '/', sameSite: 'lax' },
  refresh: { name: 'rt', path: '/api/auth', sameSite: 'strict' },
  expiry: { name: 'sx', path: '/', sameSite: 'lax', httpOnly: false },
} as const;
const STAFF = {
  access: { name: '__Secure-adm_at', path: '/admin', sameSite: 'strict' },
  refresh: { name: '__Secure-adm_rt', path: '/admin', sameSite: 'strict' },
  expiry: {
    name: '__Secure-adm_sx',
    path: '/admin',
    sameSite: 'strict',
    httpOnly: false,
  },
} as const;
const CHALLENGE = {
  name: '__Secure-adm_2fa',
  path: '/admin',
  sameSite: 'strict',
} as const;
const CART = { name: 'cart_sid', path: '/', sameSite: 'lax' } as const;
const HAS_CART = {
  name: 'cart_has',
  path: '/',
  sameSite: 'lax',
  httpOnly: false,
} as const;

interface Cookie extends Pick<CookieOptions, 'sameSite' | 'httpOnly'> {
  name: string;
  path: string;
}

export function readCookies(header: string | undefined): Map<string, string> {
  const cookies = new Map<string, string>();
  for (const part of (header ?? '').split(';')) {
    const at = part.indexOf('=');
    const name = part.slice(0, Math.max(at, 0)).trim();
    // The first one counts: browsers send the most specific path first.
    if (!name || cookies.has(name)) continue;
    try {
      cookies.set(name, decodeURIComponent(part.slice(at + 1).trim()));
    } catch {
      // Not one of ours.
    }
  }
  return cookies;
}

/**
 * A visitor's browser that calls the storefront API itself: its sign-in and bag are in cookies.
 * Tokens never go in an answer to it, where scripts of the page could read them.
 */
export class Browser {
  /** The staff console, whose cookies are its own. */
  readonly isStaff: boolean;
  /** The bag's id: the device's, or a new one that `keepCart` makes the device's. */
  readonly cartId: string;
  private readonly cookies: Map<string, string>;

  constructor(
    private readonly request: Request,
    private readonly response: Response,
  ) {
    this.cookies = readCookies(request.headers.cookie);
    this.isStaff = isStaffUrl(request.originalUrl);
    const cartId = this.read(CART);
    this.cartId = cartId && CART_ID.test(cartId) ? cartId : randomUUID();
  }

  get accessToken() {
    return this.read(this.names.access);
  }

  get refreshToken() {
    return this.read(this.names.refresh);
  }

  /** Between the two steps of a staff sign-in. */
  get challengeId() {
    return this.read(CHALLENGE);
  }

  /** Signed in, but the access token's time is over: the page renews it and asks again. */
  get needsRefresh() {
    return (
      !this.accessToken &&
      Boolean(this.refreshToken ?? this.read(this.names.expiry))
    );
  }

  /** A page of the shop sent this, not one of another site in the visitor's name. */
  get isFromShop(): boolean {
    const origin = this.request.header('origin');
    return origin
      ? env().STOREFRONT_ORIGINS.includes(origin)
      : this.request.header('sec-fetch-site') === 'same-origin';
  }

  /** Only a shop opened over plain http (development) can't have Secure cookies. */
  private get isOnHttps(): boolean {
    const { NODE_ENV, STOREFRONT_URL } = env();
    // Opening a page sends no Origin: then it is the shop's own address, https on the live site.
    const shop =
      this.request.header('origin') ??
      (NODE_ENV === 'production' ? 'https:' : STOREFRONT_URL);
    return shop?.startsWith('https:') ?? false;
  }

  signIn(tokens: Tokens) {
    const { access, refresh, expiry } = this.names;
    const left = (until: number) => Math.max(1000, until - Date.now());
    // Without "remember me" the sign-in ends with the browser.
    const age = tokens.remember ? left(tokens.refreshExpiresAt) : undefined;
    this.write(access, tokens.accessToken, left(tokens.accessExpiresAt));
    this.write(refresh, tokens.refreshToken, age);
    this.write(expiry, String(tokens.accessExpiresAt), age);
    if (this.isStaff) this.endChallenge();
  }

  signOut() {
    const { access, refresh, expiry } = this.names;
    for (const cookie of [access, refresh, expiry]) this.write(cookie, '', 0);
    if (this.isStaff) this.endChallenge();
  }

  startChallenge(id: string) {
    this.write(CHALLENGE, id, CHALLENGE_AGE);
  }

  endChallenge() {
    this.write(CHALLENGE, '', 0);
  }

  /** This device has a bag now; every change of it renews the 30 days. */
  keepCart() {
    this.write(CART, this.cartId, CART_AGE);
    this.write(HAS_CART, '1', CART_AGE);
  }

  private get names() {
    return this.isStaff ? STAFF : CUSTOMER;
  }

  private read({ name }: Cookie) {
    return this.cookies.get(name) || undefined;
  }

  private write(
    { name, path, sameSite, httpOnly = true }: Cookie,
    value: string,
    maxAge: number | undefined,
  ) {
    this.response.cookie(name, value, {
      path,
      sameSite,
      httpOnly,
      secure: name.startsWith('__Secure-') || this.isOnHttps,
      ...(maxAge !== undefined && { maxAge }),
    });
  }
}

type BrowserRequest = Request & { storeBrowser?: Browser };

/** The browser that sent this request; null when the storefront's server did. */
export const browserOf = (request: Request): Browser | null =>
  (request as BrowserRequest).storeBrowser ?? null;

/** `@FromBrowser() browser: Browser | null`, for routes that answer a browser differently. */
export const FromBrowser = createParamDecorator(
  (_: unknown, context: ExecutionContext): Browser | null =>
    browserOf(context.switchToHttp().getRequest<Request>()),
);

/**
 * Express middleware, for a shop whose browsers call this API themselves (STOREFRONT_ORIGINS; off
 * without it, and then StorefrontKeyGuard refuses whoever has no key). The storefront's server sends
 * its key; a storefront request without one comes from a browser. A browser's cookies become the
 * headers that the storefront's server sends for its visitors, so guards and handlers work the same
 * for both. What a browser writes in those headers itself never counts.
 */
export function browserRequests(
  request: Request,
  response: Response,
  next: NextFunction,
) {
  const { headers } = request;
  const { STOREFRONT_API_KEY, STOREFRONT_ORIGINS } = env();
  if (
    !STOREFRONT_API_KEY ||
    STOREFRONT_ORIGINS.length === 0 ||
    headers[STOREFRONT_KEY_HEADER] !== undefined ||
    !isStoreUrl(request.originalUrl)
  )
    return next();

  const browser = new Browser(request, response);
  (request as BrowserRequest).storeBrowser = browser;
  const set = (name: string, value: string | undefined) => {
    if (value === undefined) delete headers[name];
    else headers[name] = value;
  };
  set('authorization', browser.accessToken && `Bearer ${browser.accessToken}`);
  set('x-cart-session', browser.cartId);
  set('x-client-ip', request.ip);
  set('x-client-user-agent', headers['user-agent']?.slice(0, MAX_USER_AGENT));
  // Answers may be about one visitor. The few that aren't say so themselves.
  response.setHeader('Cache-Control', 'no-store');
  next();
}

/**
 * The `Authorization` header of whoever signed in. A browser whose access token has ended is told
 * to renew it first, so a customer's request is never answered as a guest's.
 */
export function authorizationOf(request: Request): string | undefined {
  if (browserOf(request)?.needsRefresh)
    throw new StoreError(401, 'TOKEN_EXPIRED', 'Session expired.');
  return request.headers.authorization;
}
