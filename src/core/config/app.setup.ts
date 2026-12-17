import {
  StandardSchemaValidationPipe,
  VersioningType,
  type INestApplication,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from './env.validation.js';
import { RequestContext } from '../http/request-context.js';
import { requestLogger } from '../http/request-logger.middleware.js';

export const API_PREFIX = 'api';

/**
 * Settings that main.ts and the e2e tests share, so tests run the app as it is deployed.
 * Routes are served under /api/v1/...
 */
export function configureApp(app: INestApplication): INestApplication {
  const config = app.get<ConfigService<Env, true>>(ConfigService);
  const trustProxy = config.get('TRUST_PROXY', { infer: true });
  // Read the client's IP from X-Forwarded-For, but only when a trusted proxy sent it.
  if (trustProxy)
    app.getHttpAdapter().getInstance().set('trust proxy', trustProxy);

  // First: every request gets an id (X-Request-Id) before anything can refuse it.
  app.use(RequestContext.middleware);
  if (config.get('REQUEST_LOGGING', { infer: true })) app.use(requestLogger);

  app.setGlobalPrefix(API_PREFIX);
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalPipes(new StandardSchemaValidationPipe());

  // The dashboards run on their own origins; only the ones in CORS_ORIGINS may call the API from a browser.
  const origins = config.get('CORS_ORIGINS', { infer: true });
  if (origins.length > 0)
    app.enableCors({ origin: origins, exposedHeaders: ['X-Request-Id'] });
  app.enableShutdownHooks();
  return app;
}
