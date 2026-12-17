import { Injectable, UnauthorizedException } from '@nestjs/common';
import { TokenService } from '@nestjs/authentication';
import type { Identifier } from '../../common/identifier/identifier.js';
import { UsersService } from '../users/users.service.js';
import { OtpService } from './otp/otp.service.js';

@Injectable()
export class AuthService {
  constructor(
    private readonly otp: OtpService,
    private readonly users: UsersService,
    private readonly tokens: TokenService,
  ) {}

  async sendOtp(identifier: Identifier) {
    const { expiresIn } = await this.otp.send(identifier);
    return { message: 'Code sent', expiresIn };
  }

  /** Signs in with a code; the first sign-in for an email / phone creates the account. */
  async verifyOtp(identifier: Identifier, code: string) {
    if (!(await this.otp.verify(identifier, code))) {
      throw new UnauthorizedException('Invalid or expired code');
    }
    const { user, created } = await this.users.findOrCreate(identifier);
    const tokens = await this.tokens.issue(user.id, { method: 'otp' });
    return { ...tokens, user, isNewUser: created };
  }

  refresh(refreshToken: string) {
    return this.tokens.refresh(refreshToken);
  }

  async logout(refreshToken: string) {
    await this.tokens.revoke(refreshToken);
  }
}
