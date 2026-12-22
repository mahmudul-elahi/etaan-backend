import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { DefaultOtpSender, OtpSender } from './otp/otp-sender.js';
import { OtpService } from './otp/otp.service.js';
import { JwtAuth } from './providers/jwt-auth.provider.js';
import { PrismaRefreshTokenStore } from './stores/prisma-refresh-token.store.js';

@Module({
  imports: [UsersModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    OtpService,
    JwtAuth,
    PrismaRefreshTokenStore,
    { provide: OtpSender, useClass: DefaultOtpSender },
  ],
  exports: [OtpService],
})
export class AuthModule {}
