import { Get } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { ApiOkResponse, ApiOperation } from '@nestjs/swagger';
import { userResponseSchema } from './dto/user.schemas.js';
import type { User } from './user.types.js';
import { UserController } from '../../core/decorators/user-controller.decorator.js';

@UserController('', 'Account')
export class MeController {
  @Get('me')
  @ApiOperation({
    summary: 'The signed-in account',
    description:
      'Both dashboards call this after sign-in; `role` says which one to open.',
  })
  @ApiOkResponse({ standardSchema: userResponseSchema })
  me(@CurrentUser() user: User) {
    return user;
  }
}
