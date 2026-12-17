import { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { RequestContext } from './request-context.js';

const logger = new Logger('HTTP');

/** Query values that are secrets (signed links) are masked in logs. */
export const hideSecrets = (url: string) =>
  url.replace(/([?&](?:token|signature)=)[^&#]*/gi, '$1***');

/**
 * Logs one line per request once the response is sent: method, path, status, time and the
 * request id. Middleware, not an interceptor, so requests that guards refuse and 404s are logged too.
 */
export function requestLogger(req: Request, res: Response, next: NextFunction) {
  const started = process.hrtime.bigint();
  const requestId = RequestContext.current()?.requestId ?? '-';
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    const line = `${req.method} ${hideSecrets(req.originalUrl)} ${res.statusCode} ${ms.toFixed(1)}ms [${requestId}]`;
    if (res.statusCode >= 500) logger.error(line);
    else if (res.statusCode >= 400) logger.warn(line);
    else logger.log(line);
  });
  next();
}
