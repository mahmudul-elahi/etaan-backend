import {
  Catch,
  HttpException,
  HttpStatus,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Prisma } from '../../generated/prisma/client.js';
import { RequestContext } from './request-context.js';
import { hideSecrets } from './request-logger.middleware.js';
import { STORE_PATH } from '../store-api/store-controller.decorator.js';
import { storeErrorBody } from '../store-api/store-error-body.js';

/** Every error response: `{ success: false, statusCode, message, code?, path, requestId, timestamp }`. */
export interface ErrorEnvelope {
  success: false;
  statusCode: number;
  message: string | string[];
  /** A machine-readable reason some errors carry, so clients need not parse the message. */
  code?: string;
  path: string;
  requestId: string | null;
  timestamp: string;
}

/**
 * Turns every error into the same envelope (the storefront API has its own, see
 * store-api/store-error-body.ts). HttpExceptions keep their status and message;
 * well-known Prisma errors become 404 / 409 / 400; anything else is a 500 whose details go
 * to the log, never to the client.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    if (host.getType() !== 'http') throw exception;
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    let status: number = HttpStatus.INTERNAL_SERVER_ERROR;
    let message: string | string[] = 'Internal server error';
    let code: string | undefined;
    let extra: Record<string, unknown> = {};
    let retryAfter: unknown;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'string') {
        message = body;
      } else if (body && typeof body === 'object') {
        const {
          message: bodyMessage,
          error,
          statusCode: _statusCode,
          code: bodyCode,
          ...rest
        } = body as Record<string, unknown>;
        message =
          (bodyMessage as string | string[] | undefined) ??
          (error as string | undefined) ??
          exception.message;
        retryAfter = rest.retryAfter;
        if (typeof bodyCode === 'string') {
          code = bodyCode;
          // Fields an error with a code adds for the client.
          extra = rest;
        }
      }
    } else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      ({ status, message } = fromPrisma(exception));
    } else if (exception instanceof Prisma.PrismaClientValidationError) {
      status = HttpStatus.BAD_REQUEST;
      message = 'Invalid data provided for a database operation.';
    }

    const requestId = RequestContext.current()?.requestId ?? null;
    if (status >= 500) {
      this.logger.error(
        `${request.method} ${hideSecrets(request.originalUrl)} ${status} [${requestId}]: ${
          exception instanceof Error ? exception.message : String(exception)
        }`,
        exception instanceof Error ? exception.stack : undefined,
      );
    }

    if (response.headersSent) return;
    if (request.originalUrl.startsWith(`${STORE_PATH}/`)) {
      if (typeof retryAfter === 'number')
        response.setHeader('Retry-After', String(retryAfter));
      response
        .status(status)
        .json(storeErrorBody({ status, message, code, extra, requestId }));
      return;
    }
    const payload: ErrorEnvelope = {
      ...extra,
      success: false,
      statusCode: status,
      message,
      ...(code && { code }),
      path: hideSecrets(request.originalUrl),
      requestId,
      timestamp: new Date().toISOString(),
    };
    response.status(status).json(payload);
  }
}

function fromPrisma(error: Prisma.PrismaClientKnownRequestError): {
  status: number;
  message: string;
} {
  switch (error.code) {
    case 'P2002': {
      const target = error.meta?.target;
      const fields = Array.isArray(target)
        ? target.join(', ')
        : typeof target === 'string'
          ? target
          : 'value';
      return {
        status: HttpStatus.CONFLICT,
        message: `A record with this ${fields} already exists.`,
      };
    }
    case 'P2025':
      return { status: HttpStatus.NOT_FOUND, message: 'Record not found.' };
    case 'P2003':
      return {
        status: HttpStatus.BAD_REQUEST,
        message: 'A related record does not exist.',
      };
    case 'P2014':
      return {
        status: HttpStatus.BAD_REQUEST,
        message:
          'The change you are trying to make would violate a required relationship.',
      };
    default:
      return {
        status: HttpStatus.INTERNAL_SERVER_ERROR,
        message: 'Internal server error',
      };
  }
}
