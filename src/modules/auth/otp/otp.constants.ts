export const OTP_LENGTH = 6;
export const OTP_TTL_MS = 5 * 60_000;
/** Wrong guesses allowed per code. */
export const OTP_MAX_ATTEMPTS = 5;
/** Minimum time between two codes for the same email / phone. */
export const OTP_RESEND_COOLDOWN_MS = 60_000;
/** Codes per email / phone per hour (caps SMS cost and guesses). */
export const OTP_MAX_PER_HOUR = 5;
