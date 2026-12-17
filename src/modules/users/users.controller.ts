import { Controller, Get } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { z } from 'zod';
import { AdminPolicy } from '../../common/policies/admin.policy.js';
import { errorResponseSchema } from '../../common/schemas/error.schema.js';
import { userResponseSchema } from './dto/user.schemas.js';
import { UsersService } from './users.service.js';

@ApiTags('Users')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Missing or invalid access token', standardSchema: errorResponseSchema })
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @Can(AdminPolicy, 'access')
  @ApiOperation({ summary: 'List all users (admin only)' })
  @ApiOkResponse({ standardSchema: z.array(userResponseSchema) })
  @ApiForbiddenResponse({ description: 'Not an admin', standardSchema: errorResponseSchema })
  findAll() {
    return this.users.findAll();
  }
}
