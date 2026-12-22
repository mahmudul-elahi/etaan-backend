import {
  createParamDecorator,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import type { Request } from 'express';
import { unauthenticated } from '../../core/store-api/store-error.js';
import type { User } from '../../generated/prisma/client.js';
import { SessionsService } from '../sessions/sessions.service.js';

export interface SignedInCustomer {
  user: User;
  /** When the access token ends. */
  expiresAt: Date;
}

type CustomerRequest = Request & { customer?: SignedInCustomer };

/** Lets a signed-in customer through; `@Customer()` is who it is. */
@Injectable()
export class CustomerGuard implements CanActivate {
  constructor(private readonly sessions: SessionsService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<CustomerRequest>();
    const { user, expiresAt } = await this.sessions.authenticate(
      'customer',
      request.headers.authorization,
    );
    if (!user) throw unauthenticated();
    request.customer = { user, expiresAt };
    return true;
  }
}

export const Customer = createParamDecorator(
  (_: unknown, context: ExecutionContext): SignedInCustomer =>
    context.switchToHttp().getRequest<CustomerRequest>().customer!,
);
