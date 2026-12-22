import { isIP } from 'node:net';
import type { Request } from 'express';

/**
 * The visitor's address as the storefront's server reports it (`x-client-ip`); null when it sent
 * none. Good for the audit log and for slowing one visitor down. Whoever can reach this API can
 * write any address here, so no limit may depend on it alone.
 */
export function clientIp(request: Request): string | null {
  const value = request.header('x-client-ip')?.trim();
  return value && isIP(value) ? value : null;
}
