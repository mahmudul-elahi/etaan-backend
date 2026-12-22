import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host.js';
import { validateEnv } from '@src/core/config/env.validation.js';
import { StorefrontKeyGuard } from '@src/core/store-api/storefront-key.guard.js';

const KEY = 'k'.repeat(32);
const configure = (key: string, revalidateSecret = '') =>
  validateEnv({
    DATABASE_URL: 'postgresql://localhost/etaan',
    JWT_SECRET: 's'.repeat(32),
    OTP_SECRET: 's'.repeat(32),
    STOREFRONT_API_KEY: key,
    REVALIDATE_SECRET: revalidateSecret,
  });
const ask = (sent?: string) =>
  new StorefrontKeyGuard().canActivate(
    new ExecutionContextHost([{ header: () => sent }]),
  );

describe('StorefrontKeyGuard', () => {
  it('lets everyone in until a key is set', () => {
    configure('');
    expect(ask()).toBe(true);
  });

  it('then only whoever sends it', () => {
    configure(KEY);
    expect(ask(KEY)).toBe(true);
    for (const sent of [undefined, '', 'x', `${KEY}k`])
      expect(() => ask(sent)).toThrow('Unknown caller.');
  });

  it('refuses a key that is easy to guess or used twice', () => {
    expect(() => configure('short')).toThrow('STOREFRONT_API_KEY');
    expect(() => configure(KEY, KEY)).toThrow('must differ');
  });
});
