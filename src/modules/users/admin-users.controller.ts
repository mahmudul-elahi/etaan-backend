import { Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation } from '@nestjs/swagger';
import { z } from 'zod';
import { userResponseSchema } from './dto/user.schemas.js';
import { UsersService } from './users.service.js';
import { AdminController } from '../../core/decorators/admin-controller.decorator.js';

@AdminController('users', 'Users')
export class AdminUsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @ApiOperation({ summary: 'List all users' })
  @ApiOkResponse({ standardSchema: z.array(userResponseSchema) })
  findAll() {
    return this.users.findAll();
  }
}
