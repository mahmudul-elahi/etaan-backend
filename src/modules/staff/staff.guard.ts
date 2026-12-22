import {
  applyDecorators,
  createParamDecorator,
  Injectable,
  SetMetadata,
  UseGuards,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiBearerAuth } from '@nestjs/swagger';
import type { Request } from 'express';
import { BrowserLimits } from '../../core/store-api/browser-limits.js';
import { authorizationOf } from '../../core/store-api/browser.js';
import { clientIp } from '../../core/store-api/client-ip.js';
import {
  StoreError,
  unauthenticated,
} from '../../core/store-api/store-error.js';
import type { Staff } from '../../generated/prisma/client.js';
import { SessionsService } from '../sessions/sessions.service.js';
import type { Actor } from './audit.service.js';
import { permissionsOf, type Permission } from './permissions.js';

const PERMISSION_KEY = 'staffPermission';

export interface SignedInStaff extends Actor {
  staff: Staff;
  /** When the access token ends. */
  expiresAt: Date;
}

type StaffRequest = Request & { staffMember?: SignedInStaff };

/** Where the request came from, for the audit log. */
export const requestOrigin = (request: Request) => ({
  ip: clientIp(request),
  // The storefront's server passes the browser on in this header (at most 300 characters); its own
  // User-Agent would say nothing.
  userAgent: request.header('x-client-user-agent') ?? null,
});

@Injectable()
export class StaffGuard implements CanActivate {
  constructor(
    private readonly sessions: SessionsService,
    private readonly reflector: Reflector,
    private readonly limits: BrowserLimits,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<StaffRequest>();
    const { staff, expiresAt } = await this.sessions.authenticate(
      'staff',
      authorizationOf(request),
    );
    if (!staff || staff.disabledAt) throw unauthenticated();
    const permission = this.reflector.getAllAndOverride<Permission | undefined>(
      PERMISSION_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (permission && !permissionsOf(staff.role).includes(permission))
      throw new StoreError(403, 'FORBIDDEN', 'Forbidden.');
    await this.limits.checkStaff(request, staff.id);
    request.staffMember = { staff, expiresAt, ...requestOrigin(request) };
    return true;
  }
}

/** A route for signed-in staff who have this permission (any staff member when none is given). */
export const StaffCan = (permission?: Permission) =>
  applyDecorators(
    SetMetadata(PERMISSION_KEY, permission),
    UseGuards(StaffGuard),
    ApiBearerAuth(),
  );

export const CurrentStaff = createParamDecorator(
  (_: unknown, context: ExecutionContext): SignedInStaff =>
    context.switchToHttp().getRequest<StaffRequest>().staffMember!,
);
