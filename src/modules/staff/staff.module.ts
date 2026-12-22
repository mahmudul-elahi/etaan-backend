import { Module } from '@nestjs/common';
import { SessionsModule } from '../sessions/sessions.module.js';
import { AuditController } from './audit.controller.js';
import { AuditService } from './audit.service.js';
import { PrismaMfaStore } from './mfa.store.js';
import { StaffAuthController } from './staff-auth.controller.js';
import { StaffLoginService } from './staff-login.service.js';

/**
 * Staff of the storefront's console: sign-in, permissions and the audit log. Staff are created
 * with `npm run staff -- add` (src/staff-cli.ts); there is no route for it.
 * Modules with staff routes import this one and use `@StaffCan()` and AuditService.
 */
@Module({
  imports: [SessionsModule],
  controllers: [StaffAuthController, AuditController],
  providers: [StaffLoginService, AuditService, PrismaMfaStore],
  exports: [SessionsModule, AuditService],
})
export class StaffModule {}
