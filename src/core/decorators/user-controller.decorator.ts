import { applyDecorators, Controller } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import {
  ApiBearerAuth,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { errorResponseSchema } from '../schemas/error.schema.js';

/**
 * User dashboard controller, served under /api/v1/user/<path>. Every route needs a signed-in account
 * (admins included). Each route acts on the caller's own data: read it with `@CurrentUser()`, never from the URL.
 */
export const UserController = (path: string, tag: string) =>
  applyDecorators(
    Controller(path ? `user/${path}` : 'user'),
    Can.Anyone(),
    ApiTags(`User · ${tag}`),
    ApiBearerAuth(),
    ApiUnauthorizedResponse({
      description: 'Missing or invalid access token',
      standardSchema: errorResponseSchema,
    }),
  );
