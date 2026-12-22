import { Body, Get, HttpCode, Post, Query, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { LimitBrowsers, LIMITS } from '../../core/store-api/browser-limits.js';
import {
  authorizationOf,
  FromBrowser,
  type Browser,
} from '../../core/store-api/browser.js';
import {
  customerLoginUrl,
  safeReturnTo,
} from '../../core/store-api/return-to.js';
import { StoreController } from '../../core/store-api/store-controller.decorator.js';
import {
  notFound,
  StoreError,
  unauthenticated,
} from '../../core/store-api/store-error.js';
import { StoreInput } from '../../core/store-api/store-input.pipe.js';
import { SessionsService } from '../sessions/sessions.service.js';
import { CustomersService, toStoreUser } from './customers.service.js';
import {
  logoutSchema,
  otpSendSchema,
  otpVerifySchema,
  refreshSchema,
  toIdentifier,
  type Contact,
  type OtpVerify,
} from './store-auth.schemas.js';
import { StoreOtpService } from './store-otp.service.js';

@StoreController('auth', 'Sign-in')
export class StoreAuthController {
  constructor(
    private readonly otp: StoreOtpService,
    private readonly customers: CustomersService,
    private readonly sessions: SessionsService,
  ) {}

  @Post('otp/send')
  @HttpCode(200)
  @LimitBrowsers(LIMITS.sendCode)
  @ApiOperation({ summary: 'Send a sign-in code by SMS or email' })
  send(@Body(new StoreInput(otpSendSchema)) body: Contact) {
    return this.otp.send(toIdentifier(body), 'login');
  }

  @Post('otp/verify')
  @HttpCode(200)
  @LimitBrowsers(LIMITS.checkCode)
  @ApiOperation({
    summary: 'Sign in with the code; a new address gets a new account',
  })
  async verify(
    @Body(new StoreInput(otpVerifySchema)) body: OtpVerify,
    @FromBrowser() browser: Browser | null,
  ) {
    const identifier = toIdentifier(body);
    await this.otp.check(identifier, body.code, 'login');
    const { user, isNew } = await this.customers.signIn(identifier);
    const tokens = await this.sessions.startCustomer(user.id, body.remember);
    const answer = { user: toStoreUser(user), isNew };
    if (!browser) return { ...answer, tokens };
    browser.signIn(tokens);
    return answer;
  }

  @Post('refresh')
  @ApiOperation({ summary: 'Swap a refresh token for a new pair' })
  async refresh(
    @Body(new StoreInput(refreshSchema)) body: { refreshToken?: string },
    @FromBrowser() browser: Browser | null,
    @Res({ passthrough: true }) response: Response,
  ) {
    const tokens = await this.renew(browser, body.refreshToken);
    // A browser has them in its cookies: there is nothing to say.
    response.status(browser ? 204 : 200);
    return browser ? undefined : { tokens };
  }

  @Get('refresh')
  @ApiOperation({
    summary: 'Browsers only: renew the sign-in, then go on to `returnTo`',
  })
  async refreshAndReturn(
    @Query('returnTo') target: unknown,
    @FromBrowser() browser: Browser | null,
    @Res() response: Response,
  ) {
    if (!browser) throw notFound('Not found.');
    const returnTo = safeReturnTo(target);
    // Without a refresh token nothing is cleared: a sign-in that works never ends here.
    let next = customerLoginUrl(returnTo);
    if (browser.refreshToken)
      try {
        await this.renew(browser);
        next = returnTo;
      } catch (error) {
        if (error instanceof StoreError)
          next = customerLoginUrl(returnTo, 'expired');
      }
    response.redirect(303, next);
  }

  @Post('logout')
  @HttpCode(204)
  @ApiOperation({ summary: 'End the sign-in and all its tokens' })
  async logout(
    @Body(new StoreInput(logoutSchema)) body: { refreshToken?: string },
    @FromBrowser() browser: Browser | null,
  ) {
    browser?.signOut();
    const token = browser ? browser.refreshToken : body.refreshToken;
    if (token) await this.sessions.end('customer', token);
  }

  @Get('me')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'The signed-in customer' })
  async me(@Req() request: Request, @FromBrowser() browser: Browser | null) {
    const authorization = authorizationOf(request);
    // A page asks this to find out whether anyone is signed in.
    if (browser && !authorization) return { user: null, session: null };
    const { user, expiresAt } = await this.sessions.authenticate(
      'customer',
      authorization,
    );
    if (!user) throw unauthenticated();
    return {
      user: toStoreUser(user),
      session: { expiresAt: expiresAt.toISOString() },
    };
  }

  /** The next pair, in the browser's cookies when one asks; a sign-in that is over leaves them. */
  private async renew(browser: Browser | null, sent?: string) {
    const refreshToken = browser ? browser.refreshToken : sent;
    try {
      if (!refreshToken) throw unauthenticated();
      const tokens = await this.sessions.refresh('customer', refreshToken);
      browser?.signIn(tokens);
      return tokens;
    } catch (error) {
      if (error instanceof StoreError) browser?.signOut();
      throw error;
    }
  }
}
