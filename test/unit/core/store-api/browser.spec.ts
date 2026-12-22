import type { Request, Response } from 'express';
import { validateEnv } from '@src/core/config/env.validation.js';
import { Browser, readCookies } from '@src/core/store-api/browser.js';

const isSecure = (
  settings: Record<string, string>,
  headers: Record<string, string> = {},
) => {
  validateEnv({
    DATABASE_URL: 'postgresql://localhost/etaan',
    JWT_SECRET: 's'.repeat(32),
    OTP_SECRET: 's'.repeat(32),
    ...settings,
  });
  const cookie = vi.fn();
  new Browser(
    {
      headers: {},
      originalUrl: '/api/cart/items',
      header: (name: string) => headers[name],
    } as unknown as Request,
    { cookie } as unknown as Response,
  ).keepCart();
  const [, , options] = cookie.mock.calls[0] as [string, string, object];
  return (options as { secure: boolean }).secure;
};

describe('Browser', () => {
  it('writes Secure cookies, except for a shop on plain http', () => {
    const live = {
      NODE_ENV: 'production',
      STOREFRONT_URL: 'https://shop.test',
      STOREFRONT_API_KEY: 'k'.repeat(32),
    };
    expect(isSecure(live)).toBe(true);
    expect(isSecure({ STOREFRONT_URL: 'https://shop.test' })).toBe(true);
    expect(isSecure({}, { origin: 'https://shop.test' })).toBe(true);
    expect(isSecure({}, { origin: 'http://localhost:3000' })).toBe(false);
    expect(isSecure({})).toBe(false);
  });

  it('reads cookies, whatever else is sent', () => {
    expect([
      ...readCookies('a=1; b=x%20y; a=2; broken=%E0%A4%A; =z; alone'),
    ]).toEqual([
      ['a', '1'],
      ['b', 'x y'],
    ]);
  });
});
