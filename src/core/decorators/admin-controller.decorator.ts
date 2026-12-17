import { applyDecorators, Controller } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { AdminPolicy } from '../policies/admin.policy.js';
import { errorResponseSchema } from '../schemas/error.schema.js';

/**
 * Admin dashboard controller, served under /api/v1/admin/<path>. Every route is limited to admins.
 * Don't put `@Can.Anyone()` or `@Public()` on a method here: either one lifts the admin check.
 */
export const AdminController = (path: string, tag: string) =>
  applyDecorators(
    Controller(`admin/${path}`),
    Can(AdminPolicy, 'access'),
    ApiTags(`Admin · ${tag}`),
    ApiBearerAuth(),
    ApiUnauthorizedResponse({
      description: 'Missing or invalid access token',
      standardSchema: errorResponseSchema,
    }),
    ApiForbiddenResponse({
      description: 'Not an admin',
      standardSchema: errorResponseSchema,
    }),
  );
