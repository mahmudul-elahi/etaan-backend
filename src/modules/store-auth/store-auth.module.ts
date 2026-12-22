import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { SessionsModule } from '../sessions/sessions.module.js';
import { CustomersService } from './customers.service.js';
import { StoreAccountController } from './store-account.controller.js';
import { StoreAuthController } from './store-auth.controller.js';
import { StoreOtpService } from './store-otp.service.js';

/**
 * Customer sign-in and account of the storefront: /store/auth and /store/account. Modules with
 * routes for guests and customers alike import this one and use ShopperGuard.
 */
@Module({
  imports: [AuthModule, SessionsModule],
  controllers: [StoreAuthController, StoreAccountController],
  providers: [StoreOtpService, CustomersService],
  exports: [SessionsModule, StoreOtpService],
})
export class StoreAuthModule {}
