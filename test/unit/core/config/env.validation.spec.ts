import { validateEnv } from '@src/core/config/env.validation.js';

const required = {
  DATABASE_URL: 'postgresql://localhost/test',
  JWT_SECRET: 'x'.repeat(32),
  OTP_SECRET: 'y'.repeat(32),
};

describe('validateEnv', () => {
  it('uses the defaults when only the required settings are set', () => {
    const env = validateEnv(required);
    expect(env).toMatchObject({
      PORT: 3000,
      CORS_ORIGINS: [],
      JWT_ACCESS_TTL: '15m',
      JWT_REFRESH_TTL: '30d',
      JWT_SESSION_MAX_TTL: '90d',
      OTP_TTL_SECONDS: 600,
      OTP_MAX_ATTEMPTS: 5,
      OTP_RESEND_COOLDOWN_SECONDS: 60,
      OTP_MAX_PER_HOUR: 5,
      RATE_LIMIT_PER_MINUTE: 60,
      OTP_SEND_PER_MINUTE: 5,
      OTP_VERIFY_PER_MINUTE: 10,
    });
  });

  it('reads the values from the environment', () => {
    const env = validateEnv({
      ...required,
      CORS_ORIGINS: 'http://localhost:3001, https://admin.etaan.com,',
      JWT_ACCESS_TTL: '1h',
      OTP_TTL_SECONDS: '120',
      OTP_SEND_PER_MINUTE: '3',
    });
    expect(env.CORS_ORIGINS).toEqual([
      'http://localhost:3001',
      'https://admin.etaan.com',
    ]);
    expect(env.JWT_ACCESS_TTL).toBe('1h');
    expect(env.OTP_TTL_SECONDS).toBe(120);
    expect(env.OTP_SEND_PER_MINUTE).toBe(3);
  });

  it('refuses a bad duration or a non-positive number', () => {
    expect(() =>
      validateEnv({ ...required, JWT_ACCESS_TTL: '15 minutes' }),
    ).toThrow(/JWT_ACCESS_TTL/);
    expect(() => validateEnv({ ...required, OTP_MAX_ATTEMPTS: '0' })).toThrow(
      /OTP_MAX_ATTEMPTS/,
    );
  });
});
