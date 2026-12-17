import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

export const SWAGGER_PATH = 'docs';

/** Swagger UI at /docs, the OpenAPI JSON at /docs-json. */
export function setupSwagger(app: INestApplication): void {
  const config = new DocumentBuilder()
    .setTitle('Etaan API')
    .setDescription(
      'Routes are grouped by audience: `/auth` sign-in (both dashboards), `/public` (no sign-in), `/user` (any signed-in account), `/admin` (admins only). ' +
        'Passwordless sign-in: `POST /auth/otp/send`, then `POST /auth/otp/verify` returns an access token. ' +
        'Click **Authorize** and paste the `accessToken` to call protected routes.',
    )
    .setVersion('1.0')
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' })
    .build();

  SwaggerModule.setup(
    SWAGGER_PATH,
    app,
    () => SwaggerModule.createDocument(app, config),
    {
      swaggerOptions: { persistAuthorization: true },
    },
  );
}
