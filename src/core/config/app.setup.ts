import {
  StandardSchemaValidationPipe,
  VersioningType,
  type INestApplication,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from './env.validation.js';

export const API_PREFIX = 'api';

/**
 * Settings that main.ts and the e2e tests share, so tests run the app as it is deployed.
 * Routes are served under /api/v1/...
 */
export function configureApp(app: INestApplication): INestApplication {
  app.setGlobalPrefix(API_PREFIX);
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalPipes(new StandardSchemaValidationPipe());

  // The dashboards run on their own origins; only the ones in CORS_ORIGINS may call the API from a browser.
  const origins = app
    .get<ConfigService<Env, true>>(ConfigService)
    .get('CORS_ORIGINS', { infer: true });
  if (origins.length > 0) app.enableCors({ origin: origins });
  app.enableShutdownHooks();
  return app;
}
