import { Module } from '@nestjs/common';
import { AdminBootstrapService } from './admin-bootstrap.service.js';
import { AdminUsersController } from './admin-users.controller.js';
import { MeController } from './me.controller.js';
import { UsersService } from './users.service.js';

/** Routes: GET /user/me (any signed-in account), GET /admin/users (admins). */
@Module({
  controllers: [MeController, AdminUsersController],
  providers: [UsersService, AdminBootstrapService],
  exports: [UsersService],
})
export class UsersModule {}
