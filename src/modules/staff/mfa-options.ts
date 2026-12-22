import type { MfaOptions } from '@nestjs/authentication';

/** Wrong codes one member may send in `lockoutWindow`, over all their sign-ins. */
const MAX_CODE_FAILURES = 20;

/**
 * Staff authenticator codes (MfaService): the API's and the staff CLI's. Secrets are sealed with
 * OTP_SECRET; prepend a new key to `keys` to rotate it.
 */
export const staffMfaOptions = (otpSecret: string): MfaOptions => ({
  encryption: { keys: [otpSecret] },
  issuer: 'Etaan staff',
  maxAttempts: MAX_CODE_FAILURES,
  lockoutWindow: '15m',
});
