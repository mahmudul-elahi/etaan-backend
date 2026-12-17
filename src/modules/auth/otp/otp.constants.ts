/**
 * Digits in a sign-in code. Not in .env on purpose: request validation and the apps' code
 * inputs depend on it, so changing it is a code change. The other OTP rules are in .env (OTP_*).
 */
export const OTP_LENGTH = 6;
