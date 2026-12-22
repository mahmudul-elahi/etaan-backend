import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host.js';
import type { Request, Response } from 'express';
import { validateEnv } from '@src/core/config/env.validation.js';
import { browserRequests } from '@src/core/store-api/browser.js';
import { StorefrontKeyGuard } from '@src/core/store-api/storefront-key.guard.js';

const KEY = 'k'.repeat(32);
const SHOP = 'https://shop.test';
const configure = (settings: Record<string, string>) =>
  validateEnv({
    DATABASE_URL: 'postgresql://localhost/etaan',
    JWT_SECRET: 's'.repeat(32),
    OTP_SECRET: 's'.repeat(32),
    ...settings,
  });

/** A request as it reaches the guard: after the middleware. */
function ask(
  headers: Record<string, string> = {},
  { method = 'GET', url = '/api/cart', ip = '10.0.0.1' } = {},
) {
  const request = {
    method,
    originalUrl: url,
    ip,
    headers,
    header: (name: string) => headers[name],
  } as unknown as Request;
  browserRequests(
    request,
    { setHeader: vi.fn() } as unknown as Response,
    vi.fn(),
  );
  return new StorefrontKeyGuard().canActivate(
    new ExecutionContextHost([request]),
  );
}

describe('StorefrontKeyGuard', () => {
  it('lets everyone in until a key is set', () => {
    configure({});
    expect(ask({}, { method: 'POST' })).toBe(true);
  });

  it('takes the key, and no other', () => {
    configure({ STOREFRONT_API_KEY: KEY });
    expect(ask({ 'x-storefront-key': KEY }, { method: 'POST' })).toBe(true);
    for (const sent of ['', 'x', `${KEY}k`])
      expect(() => ask({ 'x-storefront-key': sent })).toThrow(
        'Unknown caller.',
      );
  });

  it('refuses browsers, even on the shop itself', () => {
    configure({ STOREFRONT_API_KEY: KEY, STOREFRONT_URL: SHOP });
    expect(() => ask()).toThrow('Unknown caller.');
    expect(() => ask({ origin: SHOP }, { method: 'POST' })).toThrow(
      'Unknown caller.',
    );
  });

  it("with STOREFRONT_ORIGINS takes a browser's changes from these pages", () => {
    configure({ STOREFRONT_API_KEY: KEY, STOREFRONT_ORIGINS: SHOP });
    const post = (headers: Record<string, string>) => () =>
      ask(headers, { method: 'POST' });
    expect(ask()).toBe(true);
    expect(post({ origin: SHOP })()).toBe(true);
    expect(post({ 'sec-fetch-site': 'same-origin' })()).toBe(true);
    expect(post({})).toThrow('Forbidden.');
    expect(post({ origin: 'https://evil.test' })).toThrow('Forbidden.');
    expect(
      post({ origin: 'https://evil.test', 'sec-fetch-site': 'same-origin' }),
    ).toThrow('Forbidden.');
  });

  it('hides the staff API from other addresses than the allowed ones', () => {
    configure({
      STOREFRONT_API_KEY: KEY,
      STOREFRONT_ORIGINS: SHOP,
      ADMIN_IP_ALLOWLIST: '10.0.0.1, 10.0.0.2',
    });
    const url = '/api/admin/orders';
    expect(ask({}, { url })).toBe(true);
    expect(() => ask({}, { url, ip: '10.0.0.9' })).toThrow('Not found.');
    expect(ask({}, { ip: '10.0.0.9' })).toBe(true);
  });
});

describe('The settings of the storefront', () => {
  it('refuse a key that is easy to guess', () => {
    expect(() => configure({ STOREFRONT_API_KEY: 'short' })).toThrow(
      'STOREFRONT_API_KEY',
    );
  });

  it('need a key on the live site', () => {
    const live = { NODE_ENV: 'production', STOREFRONT_URL: SHOP };
    expect(() => configure(live)).toThrow('required in production');
    expect(() => configure({ ...live, STOREFRONT_API_KEY: KEY })).not.toThrow();
  });

  it('read STOREFRONT_ORIGINS as addresses, and are closed without it', () => {
    expect(configure({ STOREFRONT_URL: SHOP }).STOREFRONT_ORIGINS).toEqual([]);
    expect(
      configure({ STOREFRONT_ORIGINS: `${SHOP}, https://www.shop.test/` })
        .STOREFRONT_ORIGINS,
    ).toEqual([SHOP, 'https://www.shop.test']);
  });
});
