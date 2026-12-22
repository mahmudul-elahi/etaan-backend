import {
  BadRequestException,
  ConflictException,
  HttpException,
  NotFoundException,
  type ArgumentsHost,
} from '@nestjs/common';
import { AllExceptionsFilter } from '@src/core/http/all-exceptions.filter.js';
import { badChoice } from '@src/core/store-api/store-error.js';
import { RequestContext } from '@src/core/http/request-context.js';
import { Prisma } from '@src/generated/prisma/client.js';

describe('AllExceptionsFilter', () => {
  const filter = new AllExceptionsFilter();

  const respond = (exception: unknown, url = '/api/v1/things?token=secret') => {
    const res = {
      headersSent: false,
      status: vi.fn().mockReturnThis(),
      setHeader: vi.fn(),
      json: vi.fn(),
    };
    const host = {
      getType: () => 'http',
      switchToHttp: () => ({
        getResponse: () => res,
        getRequest: () => ({ method: 'GET', originalUrl: url }),
      }),
    } as unknown as ArgumentsHost;
    RequestContext.run(
      { requestId: 'req-1', ipAddress: null, userAgent: null },
      () => filter.catch(exception, host),
    );
    return {
      status: res.status.mock.calls[0]?.[0] as number,
      body: res.json.mock.calls[0]?.[0] as Record<string, unknown>,
      headers: Object.fromEntries(res.setHeader.mock.calls) as Record<
        string,
        string
      >,
    };
  };

  it('keeps an HttpException status and message, in the envelope', () => {
    const { status, body } = respond(new NotFoundException('File not found'));
    expect(status).toBe(404);
    expect(body).toMatchObject({
      success: false,
      statusCode: 404,
      message: 'File not found',
      requestId: 'req-1',
      path: '/api/v1/things?token=***',
    });
    expect(body).not.toHaveProperty('error');
  });

  it('keeps validation messages as a list', () => {
    const { body } = respond(
      new BadRequestException(['a is required', 'b is too long']),
    );
    expect(body.message).toEqual(['a is required', 'b is too long']);
  });

  it('passes on a code and the fields that come with it', () => {
    const { body } = respond(
      new ConflictException({
        message: 'In use',
        code: 'FILE_IN_USE',
        usages: 2,
      }),
    );
    expect(body).toMatchObject({
      code: 'FILE_IN_USE',
      usages: 2,
      message: 'In use',
    });
  });

  it('maps Prisma unique and not-found errors', () => {
    const known = (code: string, meta?: Record<string, unknown>) =>
      new Prisma.PrismaClientKnownRequestError('x', {
        code,
        clientVersion: '7',
        meta,
      });
    expect(respond(known('P2002', { target: ['email'] }))).toMatchObject({
      status: 409,
      body: { message: 'A record with this email already exists.' },
    });
    expect(respond(known('P2025')).status).toBe(404);
  });

  it('hides the details of unexpected errors', () => {
    const { status, body } = respond(
      new Error('connection string with password'),
    );
    expect(status).toBe(500);
    expect(body.message).toBe('Internal server error');
  });

  describe('under /api/store', () => {
    const url = '/api/store/catalog/products';

    it("answers in the storefront's shape", () => {
      const { status, body, headers } = respond(
        new HttpException(
          { statusCode: 429, message: 'Wait', retryAfter: 7 },
          429,
        ),
        url,
      );
      expect(status).toBe(429);
      expect(body).toEqual({
        error: {
          status: 429,
          code: 'RATE_LIMITED',
          message: 'Wait',
          requestId: 'req-1',
        },
      });
      expect(headers).toEqual({ 'Retry-After': '7' });
    });

    it('names the wrong fields', () => {
      expect(respond(badChoice('slug'), url).body).toMatchObject({
        error: {
          code: 'VALIDATION_FAILED',
          fieldErrors: { slug: ['invalid'] },
        },
      });
    });

    it('says nothing about an unexpected error', () => {
      const { status, body } = respond(new Error('password=hunter2'), url);
      expect(status).toBe(500);
      expect(body).toMatchObject({ error: { code: 'INTERNAL' } });
      expect(JSON.stringify(body)).not.toContain('hunter2');
    });
  });
});
