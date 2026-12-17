import { Body, Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { CurrentUser, Public } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { errorResponseSchema } from '../../common/schemas/error.schema.js';
import { userResponseSchema } from '../users/dto/user.schemas.js';
import type { User } from '../users/user.types.js';
import { AuthService } from './auth.service.js';
import {
  refreshTokenSchema,
  sendOtpSchema,
  verifyOtpSchema,
  type RefreshTokenDto,
  type SendOtpDto,
  type VerifyOtpDto,
} from './dto/auth-request.schemas.js';
import { sendOtpResponseSchema, signInResponseSchema, tokenPairSchema } from './dto/auth-response.schemas.js';

@ApiTags('Auth')
@ApiBadRequestResponse({ description: 'Invalid request body', standardSchema: errorResponseSchema })
@ApiTooManyRequestsResponse({ description: 'Rate limited', standardSchema: errorResponseSchema })
@Controller('auth')
@UseGuards(ThrottlerGuard)
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('otp/send')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Step 1: send a sign-in code',
    description: 'Sends a 6-digit code to the email or phone. One code per minute, five per hour.',
  })
  @ApiOkResponse({ standardSchema: sendOtpResponseSchema })
  sendOtp(@Body({ schema: sendOtpSchema }) body: SendOtpDto) {
    return this.auth.sendOtp(body.identifier);
  }

  @Public()
  @Post('otp/verify')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Step 2: sign in (or register) with the code',
    description: 'Returns tokens. The first sign-in for an email or phone creates the account.',
  })
  @ApiOkResponse({ standardSchema: signInResponseSchema })
  @ApiUnauthorizedResponse({ description: 'Wrong, expired or used code', standardSchema: errorResponseSchema })
  verifyOtp(@Body({ schema: verifyOtpSchema }) body: VerifyOtpDto) {
    return this.auth.verifyOtp(body.identifier, body.code);
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  @ApiOperation({ summary: 'Get a new token pair', description: 'Each refresh token works once.' })
  @ApiOkResponse({ standardSchema: tokenPairSchema })
  @ApiUnauthorizedResponse({ description: 'Unknown, expired or reused refresh token', standardSchema: errorResponseSchema })
  refresh(@Body({ schema: refreshTokenSchema }) body: RefreshTokenDto) {
    return this.auth.refresh(body.refreshToken);
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  @ApiOperation({ summary: 'Sign out', description: 'Revokes the refresh token.' })
  @ApiNoContentResponse({ description: 'Signed out' })
  logout(@Body({ schema: refreshTokenSchema }) body: RefreshTokenDto) {
    return this.auth.logout(body.refreshToken);
  }

  @Get('me')
  @Can.Anyone()
  @ApiBearerAuth()
  @ApiOperation({ summary: 'The signed-in user' })
  @ApiOkResponse({ standardSchema: userResponseSchema })
  @ApiUnauthorizedResponse({ description: 'Missing or invalid access token', standardSchema: errorResponseSchema })
  me(@CurrentUser() user: User) {
    return user;
  }
}
