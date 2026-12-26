import { Module } from '@nestjs/common';
import { SessionsModule } from '../sessions/sessions.module.js';
import { AuditController } from './audit.controller.js';
import { AuditService } from './audit.service.js';
import { PrismaMfaStore } from './mfa.store.js';
import { MeController } from './me.controller.js';
import { RolesController } from './roles.controller.js';
import { RolesService } from './roles.service.js';
import { StaffAccountsController } from './staff-accounts.controller.js';
import { StaffAccountsService } from './staff-accounts.service.js';
import { StaffAuthController } from './staff-auth.controller.js';
import { StaffLoginService } from './staff-login.service.js';

/**
 * Staff of the storefront's console: sign-in, accounts, roles, permissions and the audit log. The
 * first owner is made with `npm run staff -- add` (src/staff-cli.ts); owners invite the others.
 * Modules with staff routes import this one and use `@StaffCan()` and AuditService.
 */
@Module({
  imports: [SessionsModule],
  controllers: [
    StaffAuthController,
    MeController,
    StaffAccountsController,
    RolesController,
    AuditController,
  ],
  providers: [
    StaffLoginService,
    StaffAccountsService,
    RolesService,
    AuditService,
    PrismaMfaStore,
  ],
  exports: [SessionsModule, AuditService, RolesService],
})
export class StaffModule {}
