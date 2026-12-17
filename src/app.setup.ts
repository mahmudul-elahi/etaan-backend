import { StandardSchemaValidationPipe, VersioningType, type INestApplication } from '@nestjs/common';

export const API_PREFIX = 'api';

/**
 * Settings that main.ts and the e2e tests share, so tests run the app as it is deployed.
 * Routes are served under /api/v1/...
 */
export function configureApp(app: INestApplication): INestApplication {
  app.setGlobalPrefix(API_PREFIX);
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  app.enableShutdownHooks();
  return app;
}
