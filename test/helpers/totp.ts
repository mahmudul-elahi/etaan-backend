import { createHmac } from 'node:crypto';

// What an authenticator app shows (RFC 6238: SHA-1, 6 digits, 30 s), so tests can sign in like
// staff do. Test-only: the API checks codes with @nestjs/authentication's MfaService.
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export const totpStep = (now: number) => Math.floor(now / 30_000);

export function totpCode(base32Secret: string, step: number): string {
  const bits = Array.from(base32Secret.replace(/=+$/, ''))
    .map((char) => BASE32.indexOf(char).toString(2).padStart(5, '0'))
    .join('');
  const key = Buffer.from(
    (bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)),
  );
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac('sha1', key).update(counter).digest();
  const offset = digest[digest.length - 1]! & 15;
  return String(
    (digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000,
  ).padStart(6, '0');
}
