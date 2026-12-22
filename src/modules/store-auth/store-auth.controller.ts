import { Body, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { StoreController } from '../../core/store-api/store-controller.decorator.js';
import { StoreInput } from '../../core/store-api/store-input.pipe.js';
import { SessionsService } from '../sessions/sessions.service.js';
import {
  Customer,
  CustomerGuard,
  type SignedInCustomer,
} from './customer.guard.js';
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
  @ApiOperation({ summary: 'Send a sign-in code by SMS or email' })
  send(@Body(new StoreInput(otpSendSchema)) body: Contact) {
    return this.otp.send(toIdentifier(body), 'login');
  }

  @Post('otp/verify')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Sign in with the code; a new address gets a new account',
  })
  async verify(@Body(new StoreInput(otpVerifySchema)) body: OtpVerify) {
    const identifier = toIdentifier(body);
    await this.otp.check(identifier, body.code, 'login');
    const { user, isNew } = await this.customers.signIn(identifier);
    const tokens = await this.sessions.startCustomer(user.id, body.remember);
    return { user: toStoreUser(user), isNew, tokens };
  }

  @Post('refresh')
  @HttpCode(200)
  @ApiOperation({ summary: 'Swap a refresh token for a new pair' })
  async refresh(
    @Body(new StoreInput(refreshSchema)) body: { refreshToken: string },
  ) {
    return {
      tokens: await this.sessions.refresh('customer', body.refreshToken),
    };
  }

  @Post('logout')
  @HttpCode(204)
  @ApiOperation({ summary: 'End the sign-in and all its tokens' })
  async logout(
    @Body(new StoreInput(logoutSchema)) body: { refreshToken?: string },
  ) {
    if (body.refreshToken)
      await this.sessions.end('customer', body.refreshToken);
  }

  @Get('me')
  @UseGuards(CustomerGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'The signed-in customer' })
  me(@Customer() { user, expiresAt }: SignedInCustomer) {
    return {
      user: toStoreUser(user),
      session: { expiresAt: expiresAt.toISOString() },
    };
  }
}
