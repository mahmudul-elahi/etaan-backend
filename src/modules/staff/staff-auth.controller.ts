import { Body, Get, HttpCode, Patch, Post, Req } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import type { Request } from 'express';
import { PrismaService } from '../../core/database/prisma.service.js';
import { StoreController } from '../../core/store-api/store-controller.decorator.js';
import { StoreInput } from '../../core/store-api/store-input.pipe.js';
import type { Staff } from '../../generated/prisma/client.js';
import type { StaffTheme } from '../../generated/prisma/enums.js';
import { SessionsService } from '../sessions/sessions.service.js';
import { AuditService } from './audit.service.js';
import { permissionsOf } from './permissions.js';
import { StaffLoginService } from './staff-login.service.js';
import {
  CurrentStaff,
  requestOrigin,
  StaffCan,
  type SignedInStaff,
} from './staff.guard.js';
import {
  staffLoginSchema,
  staffLogoutSchema,
  staffPreferencesSchema,
  staffRefreshSchema,
  staffVerifySchema,
  type StaffLogin,
  type StaffVerify,
} from './staff.schemas.js';

/** The staff member as the console may see them: no hash, no secret. */
const toProfile = (staff: Staff) => ({
  id: staff.id,
  name: staff.name,
  email: staff.email,
  role: staff.role,
  permissions: permissionsOf(staff.role),
  theme: staff.theme,
});

const asEntity = (staff: Staff) => ({
  type: 'staff',
  id: staff.id,
  label: staff.name,
});

@StoreController('admin', 'Staff sign-in')
export class StaffAuthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly login: StaffLoginService,
    private readonly sessions: SessionsService,
    private readonly audit: AuditService,
  ) {}

  @Post('auth/login')
  @HttpCode(200)
  @ApiOperation({ summary: 'Step 1: email and password' })
  password(
    @Body(new StoreInput(staffLoginSchema)) body: StaffLogin,
    @Req() request: Request,
  ) {
    return this.login.checkPassword(body, requestOrigin(request).ip);
  }

  @Post('auth/verify-2fa')
  @HttpCode(200)
  @ApiOperation({ summary: 'Step 2: the code from the authenticator app' })
  async code(
    @Body(new StoreInput(staffVerifySchema)) body: StaffVerify,
    @Req() request: Request,
  ) {
    const staff = await this.login.checkCode(body);
    const tokens = await this.sessions.startStaff(staff.id);
    await this.audit.write(
      this.prisma,
      { staff, ...requestOrigin(request) },
      { action: 'signedIn', entity: asEntity(staff) },
    );
    return { staff: toProfile(staff), tokens };
  }

  @Post('auth/refresh')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Swap a refresh token for a new pair (8 h at most)',
  })
  async refresh(
    @Body(new StoreInput(staffRefreshSchema)) body: { refreshToken: string },
  ) {
    return { tokens: await this.sessions.refresh('staff', body.refreshToken) };
  }

  @Post('auth/logout')
  @HttpCode(204)
  @ApiOperation({ summary: 'End the sign-in and all its tokens' })
  async logout(
    @Body(new StoreInput(staffLogoutSchema)) body: { refreshToken?: string },
    @Req() request: Request,
  ) {
    if (!body.refreshToken) return;
    const session = await this.sessions.end('staff', body.refreshToken);
    if (!session?.staffId) return;
    const staff = await this.prisma.staff.findUnique({
      where: { id: session.staffId },
    });
    if (staff)
      await this.audit.write(
        this.prisma,
        { staff, ...requestOrigin(request) },
        { action: 'signedOut', entity: asEntity(staff) },
      );
  }

  @Get('auth/me')
  @StaffCan()
  @ApiOperation({ summary: 'The signed-in staff member' })
  me(@CurrentStaff() { staff, expiresAt }: SignedInStaff) {
    return {
      staff: toProfile(staff),
      session: { expiresAt: expiresAt.toISOString() },
    };
  }

  @Patch('me/preferences')
  @StaffCan()
  @ApiOperation({ summary: "Save the staff member's theme" })
  async preferences(
    @CurrentStaff() { staff }: SignedInStaff,
    @Body(new StoreInput(staffPreferencesSchema)) body: { theme: StaffTheme },
  ) {
    const saved = await this.prisma.staff.update({
      where: { id: staff.id },
      data: { theme: body.theme },
    });
    return { staff: toProfile(saved) };
  }
}
