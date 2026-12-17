import { randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Request, Response } from 'express';

/** What is known about the request being handled, anywhere down the call chain. */
export interface RequestContextStore {
  requestId: string;
  ipAddress: string | null;
  userAgent: string | null;
}

export const REQUEST_ID_HEADER = 'X-Request-Id';

/** An incoming id is echoed into headers and logs, so only a short, plain one is kept. */
const VALID_REQUEST_ID = /^[\w.-]{1,128}$/;
const MAX_USER_AGENT_LENGTH = 512;

const storage = new AsyncLocalStorage<RequestContextStore>();

/**
 * Per-request context, readable without passing it around (`RequestContext.current()`).
 * Outside a request (queue jobs, the seed) there is none.
 */
export const RequestContext = {
  /**
   * Express middleware, first in the chain: gives every request an id (the caller's
   * X-Request-Id when it is well formed, otherwise a new UUID), echoes it in the
   * response header, and opens the context. Runs before guards, so 401s and 429s carry it too.
   */
  middleware: (req: Request, res: Response, next: NextFunction): void => {
    const incoming = req.header(REQUEST_ID_HEADER);
    const requestId =
      incoming && VALID_REQUEST_ID.test(incoming) ? incoming : randomUUID();
    res.setHeader(REQUEST_ID_HEADER, requestId);
    const userAgent = req.get('user-agent');
    storage.run(
      {
        requestId,
        ipAddress: req.ip ?? null,
        userAgent: userAgent ? userAgent.slice(0, MAX_USER_AGENT_LENGTH) : null,
      },
      next,
    );
  },

  current: (): RequestContextStore | undefined => storage.getStore(),

  /** Runs `fn` inside a given context, e.g. in tests. */
  run: <T>(store: RequestContextStore, fn: () => T): T =>
    storage.run(store, fn),
};
