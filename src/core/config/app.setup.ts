import {
  StandardSchemaValidationPipe,
  VersioningType,
  type INestApplication,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from './env.validation.js';
import { json, type NextFunction, type Request, type Response } from 'express';
import { browserRequests } from '../store-api/browser.js';
import { isFromStorefront } from '../store-api/storefront-key.guard.js';
import { RequestContext } from '../http/request-context.js';
import { requestLogger } from '../http/request-logger.middleware.js';

export const API_PREFIX = 'api';

/** 3 MB as base64, a photo or a piece of a video, and the JSON around it. */
const PHOTO_BODY_LIMIT = '4300kb';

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
  app.use(browserRequests);

  // Photos and pieces of videos arrive from the storefront's server as JSON, bigger than any other
  // body may be (see PhotoUploadsService and VideosService).
  // Wrapped, because Nest leaves out its own JSON parser when it finds one by its name. Only the
  // storefront gets the bigger limit: this runs before StorefrontKeyGuard can refuse anyone.
  const photoBody = json({ limit: PHOTO_BODY_LIMIT });
  app.use(
    [
      `/${API_PREFIX}/admin/media/:id/upload`,
      `/${API_PREFIX}/admin/videos/:id/parts/:n`,
    ],
    (req: Request, res: Response, next: NextFunction) =>
      isFromStorefront(req) ? photoBody(req, res, next) : next(),
  );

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
