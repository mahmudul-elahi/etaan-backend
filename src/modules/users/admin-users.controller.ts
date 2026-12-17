import { Get, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation } from '@nestjs/swagger';
import { paginatedSchema } from '../../core/pagination/pagination.js';
import {
  listUsersQuerySchema,
  userResponseSchema,
  type ListUsersQuery,
} from './dto/user.schemas.js';
import { UsersService } from './users.service.js';
import { AdminController } from '../../core/decorators/admin-controller.decorator.js';

@AdminController('users', 'Users')
export class AdminUsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @ApiOperation({ summary: 'List users, a page at a time' })
  @ApiOkResponse({ standardSchema: paginatedSchema(userResponseSchema) })
  list(@Query({ schema: listUsersQuerySchema }) query: ListUsersQuery) {
    return this.users.list(query);
  }
}
