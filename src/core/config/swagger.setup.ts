import type { INestApplication } from '@nestjs/common';
import {
  DocumentBuilder,
  SwaggerModule,
  type OpenAPIObject,
} from '@nestjs/swagger';
import { BYPASS_TRANSFORM_EXTENSION } from '../decorators/bypass-transform.decorator.js';

export const SWAGGER_PATH = 'docs';

/** Swagger UI at /docs, the OpenAPI JSON at /docs-json. */
export function setupSwagger(app: INestApplication): void {
  let document: OpenAPIObject | undefined;
  SwaggerModule.setup(
    SWAGGER_PATH,
    app,
    () => (document ??= createOpenApiDocument(app)),
    { swaggerOptions: { persistAuthorization: true } },
  );
}

/**
 * The OpenAPI document of every route, served at /docs-json and written by
 * `npm run openapi:export` for the dashboards' generated API types.
 */
export function createOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('Etaan API')
    .setDescription(
      'Routes are grouped by audience: `/auth` sign-in (both dashboards), `/public` (no sign-in), `/user` (any signed-in account), `/admin` (admins only). ' +
        'Successful JSON responses are wrapped as `{ success: true, statusCode, data, timestamp }`; errors are `{ success: false, statusCode, message, code?, path, requestId, timestamp }`. ' +
        'Every response carries an `X-Request-Id` header (send your own to trace a request). ' +
        'Passwordless sign-in: `POST /auth/otp/send`, then `POST /auth/otp/verify` returns an access token. ' +
        'Click **Authorize** and paste the `data.accessToken` to call protected routes.',
    )
    .setVersion('1.0')
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' })
    .build();
  return wrapSuccessResponses(SwaggerModule.createDocument(app, config));
}

const HTTP_METHODS = [
  'get',
  'put',
  'post',
  'delete',
  'patch',
  'options',
  'head',
] as const;

/**
 * Shows each 2xx JSON response inside the envelope TransformInterceptor adds, so controllers
 * document only their `data`. Routes with @BypassTransform() are left as they are.
 */
function wrapSuccessResponses(document: OpenAPIObject): OpenAPIObject {
  for (const item of Object.values(document.paths)) {
    for (const method of HTTP_METHODS) {
      const operation = item[method] as
        | (Record<string, unknown> & { responses?: Record<string, unknown> })
        | undefined;
      if (!operation) continue;
      if (operation[BYPASS_TRANSFORM_EXTENSION]) {
        delete operation[BYPASS_TRANSFORM_EXTENSION];
        continue;
      }
      for (const [status, response] of Object.entries(
        operation.responses ?? {},
      )) {
        if (!/^2\d\d$/.test(status) || status === '204') continue;
        const json = (
          response as { content?: Record<string, { schema?: unknown }> }
        ).content?.['application/json'];
        if (!json?.schema) continue;
        json.schema = {
          type: 'object',
          required: ['success', 'statusCode', 'data', 'timestamp'],
          properties: {
            success: { type: 'boolean', enum: [true] },
            statusCode: { type: 'integer', example: Number(status) },
            data: json.schema,
            timestamp: { type: 'string', format: 'date-time' },
          },
        };
      }
    }
  }
  return document;
}
