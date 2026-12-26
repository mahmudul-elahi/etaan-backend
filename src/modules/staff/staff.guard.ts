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
  forbidden,
  unauthenticated,
} from '../../core/store-api/store-error.js';
import type { Staff } from '../../generated/prisma/client.js';
import { SessionsService } from '../sessions/sessions.service.js';
import type { Actor } from './audit.service.js';
import type { Permission } from './permissions.js';
import { RolesService } from './roles.service.js';

const PERMISSION_KEY = 'staffPermission';

export interface SignedInStaff extends Actor {
  staff: Staff;
  /** As of this request: a change of their role counts from the next one. */
  permissions: Permission[];
  sessionId: string;
  /** When the access token ends. */
  expiresAt: Date;
}

export const may = (staff: SignedInStaff, permission: Permission) =>
  staff.permissions.includes(permission);

/** For what a route's own `@StaffCan` can't tell: a right that depends on the body. */
export function assertMay(staff: SignedInStaff, permission: Permission): void {
  if (!may(staff, permission)) throw forbidden();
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
    private readonly roles: RolesService,
    private readonly reflector: Reflector,
    private readonly limits: BrowserLimits,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<StaffRequest>();
    const { id, staff, expiresAt } = await this.sessions.authenticate(
      'staff',
      authorizationOf(request),
    );
    if (!staff || staff.disabledAt) throw unauthenticated();
    const needed =
      this.reflector.getAllAndOverride<Permission[] | undefined>(
        PERMISSION_KEY,
        [context.getHandler(), context.getClass()],
      ) ?? [];
    const { permissions, roleName } = await this.roles.accessOf(staff.role);
    if (needed.length > 0 && !needed.some((code) => permissions.includes(code)))
      throw forbidden();
    await this.limits.checkStaff(request, staff.id);
    request.staffMember = {
      staff,
      permissions,
      roleName,
      sessionId: id,
      expiresAt,
      ...requestOrigin(request),
    };
    return true;
  }
}

/** A route for signed-in staff with this permission, or one of these; for all staff without any. */
export const StaffCan = (...permissions: Permission[]) =>
  applyDecorators(
    SetMetadata(PERMISSION_KEY, permissions),
    UseGuards(StaffGuard),
    ApiBearerAuth(),
  );

export const CurrentStaff = createParamDecorator(
  (_: unknown, context: ExecutionContext): SignedInStaff =>
    context.switchToHttp().getRequest<StaffRequest>().staffMember!,
);
