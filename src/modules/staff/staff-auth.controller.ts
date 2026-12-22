import {
  Body,
  Get,
  HttpCode,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { PrismaService } from '../../core/database/prisma.service.js';
import { LimitBrowsers, LIMITS } from '../../core/store-api/browser-limits.js';
import { FromBrowser, type Browser } from '../../core/store-api/browser.js';
import {
  safeStaffReturnTo,
  staffLoginUrl,
} from '../../core/store-api/return-to.js';
import { StoreController } from '../../core/store-api/store-controller.decorator.js';
import {
  notFound,
  StoreError,
  unauthenticated,
} from '../../core/store-api/store-error.js';
import { StoreInput } from '../../core/store-api/store-input.pipe.js';
import type { Staff } from '../../generated/prisma/client.js';
import type { StaffTheme } from '../../generated/prisma/enums.js';
import { SessionsService } from '../sessions/sessions.service.js';
import { AuditService } from './audit.service.js';
import { permissionsOf } from './permissions.js';
import { challengeExpired, StaffLoginService } from './staff-login.service.js';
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
  @LimitBrowsers(LIMITS.staffLogin)
  @ApiOperation({ summary: 'Step 1: email and password' })
  async password(
    @Body(new StoreInput(staffLoginSchema)) body: StaffLogin,
    @Req() request: Request,
    @FromBrowser() browser: Browser | null,
  ) {
    const challenge = await this.login.checkPassword(
      body,
      requestOrigin(request).ip,
    );
    if (!browser) return challenge;
    browser.startChallenge(challenge.challengeId);
    return { next: '2fa' };
  }

  @Post('auth/verify-2fa')
  @HttpCode(200)
  @ApiOperation({ summary: 'Step 2: the code from the authenticator app' })
  async code(
    @Body(new StoreInput(staffVerifySchema)) body: StaffVerify,
    @Req() request: Request,
    @FromBrowser() browser: Browser | null,
  ) {
    const staff = await this.checkCode(body, browser);
    const tokens = await this.sessions.startStaff(staff.id);
    await this.audit.write(
      this.prisma,
      { staff, ...requestOrigin(request) },
      { action: 'signedIn', entity: asEntity(staff) },
    );
    const answer = { staff: toProfile(staff) };
    if (!browser) return { ...answer, tokens };
    browser.signIn(tokens);
    return answer;
  }

  @Post('auth/refresh')
  @ApiOperation({
    summary: 'Swap a refresh token for a new pair (8 h at most)',
  })
  async refresh(
    @Body(new StoreInput(staffRefreshSchema)) body: { refreshToken?: string },
    @FromBrowser() browser: Browser | null,
    @Res({ passthrough: true }) response: Response,
  ) {
    const tokens = await this.renew(browser, body.refreshToken);
    // A browser has them in its cookies: there is nothing to say.
    response.status(browser ? 204 : 200);
    return browser ? undefined : { tokens };
  }

  @Get('auth/refresh')
  @ApiOperation({
    summary: 'Browsers only: renew the sign-in, then go on to `returnTo`',
  })
  async refreshAndReturn(
    @Query('returnTo') target: unknown,
    @FromBrowser() browser: Browser | null,
    @Res() response: Response,
  ) {
    if (!browser) throw notFound('Not found.');
    const returnTo = safeStaffReturnTo(target);
    // Without a refresh token nothing is cleared: a sign-in that works never ends here.
    let next = staffLoginUrl(returnTo);
    if (browser.refreshToken)
      try {
        await this.renew(browser);
        next = returnTo;
      } catch (error) {
        if (error instanceof StoreError)
          next = staffLoginUrl(returnTo, 'expired');
      }
    response.redirect(303, next);
  }

  @Post('auth/logout')
  @HttpCode(204)
  @ApiOperation({ summary: 'End the sign-in and all its tokens' })
  async logout(
    @Body(new StoreInput(staffLogoutSchema)) body: { refreshToken?: string },
    @Req() request: Request,
    @FromBrowser() browser: Browser | null,
  ) {
    browser?.signOut();
    const token = browser ? browser.refreshToken : body.refreshToken;
    if (!token) return;
    const session = await this.sessions.end('staff', token);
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

  /** The challenge is in a browser's cookie, and goes with its last try. */
  private async checkCode(body: StaffVerify, browser: Browser | null) {
    const challengeId = browser ? browser.challengeId : body.challengeId;
    try {
      if (!challengeId) throw challengeExpired();
      return await this.login.checkCode(challengeId, body.code);
    } catch (error) {
      if (error instanceof StoreError && error.code !== 'CODE_WRONG')
        browser?.endChallenge();
      throw error;
    }
  }

  /** The next pair, in the browser's cookies when one asks; a sign-in that is over leaves them. */
  private async renew(browser: Browser | null, sent?: string) {
    const refreshToken = browser ? browser.refreshToken : sent;
    try {
      if (!refreshToken) throw unauthenticated();
      const tokens = await this.sessions.refresh('staff', refreshToken);
      browser?.signIn(tokens);
      return tokens;
    } catch (error) {
      if (error instanceof StoreError) browser?.signOut();
      throw error;
    }
  }
}
