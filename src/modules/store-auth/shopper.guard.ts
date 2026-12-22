import { createHash } from 'node:crypto';
import {
  createParamDecorator,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import type { Request } from 'express';
import { authorizationOf } from '../../core/store-api/browser.js';
import {
  StoreError,
  unauthenticated,
} from '../../core/store-api/store-error.js';
import type { User } from '../../generated/prisma/client.js';
import { SessionsService } from '../sessions/sessions.service.js';

/** Someone who shops, signed in or not. */
export interface Shopper {
  user: User | null;
  /** SHA-256 of `x-cart-session`, the device's bag id: knowing the id is what gives access. */
  sessionHash: string | null;
}

/** Whose bag or checkout it is: the customer's when signed in, else the device's. */
export type ShopOwner = { userId: string } | { sessionHash: string };

type ShopperRequest = Request & { shopper?: Shopper };

const SESSION = /^[A-Za-z0-9_-]{16,120}$/;

export const hashSession = (session: string) =>
  createHash('sha256').update(session).digest('hex');

/**
 * Finds out who shops: `@CurrentShopper()`. A sign-in that doesn't work any more is a 401, never
 * the guest's bag: the storefront refreshes it and asks again.
 */
@Injectable()
export class ShopperGuard implements CanActivate {
  constructor(private readonly sessions: SessionsService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<ShopperRequest>();
    const authorization = authorizationOf(request);
    const session = request.header('x-cart-session') ?? '';
    request.shopper = {
      user:
        authorization === undefined ? null : await this.customer(authorization),
      sessionHash: SESSION.test(session) ? hashSession(session) : null,
    };
    return true;
  }

  private async customer(authorization: string): Promise<User> {
    const { user } = await this.sessions.authenticate(
      'customer',
      authorization,
    );
    if (!user) throw unauthenticated();
    return user;
  }
}

export const CurrentShopper = createParamDecorator(
  (_: unknown, context: ExecutionContext): Shopper =>
    context.switchToHttp().getRequest<ShopperRequest>().shopper!,
);

export function ownerOf({ user, sessionHash }: Shopper): ShopOwner {
  if (user) return { userId: user.id };
  if (sessionHash) return { sessionHash };
  throw new StoreError(
    422,
    'VALIDATION_FAILED',
    'Send x-cart-session or sign in.',
    { fieldErrors: { 'x-cart-session': ['required'] } },
  );
}
