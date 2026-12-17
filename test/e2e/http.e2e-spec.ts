import 'dotenv/config';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '@src/app.module.js';
import { configureApp } from '@src/core/config/app.setup.js';

describe('HTTP basics (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = configureApp(moduleRef.createNestApplication());
    await app.init();
  });

  afterAll(() => app.close());

  const http = () => request(app.getHttpServer());

  it('reports health at /api/health, outside the envelope', async () => {
    const res = await http().get('/api/health').expect(200);
    expect(res.body).toMatchObject({
      status: 'ok',
      info: { database: { status: 'up' }, redis: { status: 'up' } },
    });
    await http().get('/api/health/storage').expect(200);
  });

  it('gives every response a request id, and echoes a well-formed one', async () => {
    const fresh = await http().get('/api/v1/user/me').expect(401);
    expect(fresh.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);

    const mine = await http()
      .get('/api/v1/user/me')
      .set('X-Request-Id', 'trace-123')
      .expect(401);
    expect(mine.headers['x-request-id']).toBe('trace-123');
    expect(mine.body.requestId).toBe('trace-123');

    const odd = await http()
      .get('/api/v1/user/me')
      .set('X-Request-Id', 'bad id <script>')
      .expect(401);
    expect(odd.headers['x-request-id']).not.toBe('bad id <script>');
  });

  it('wraps errors in the envelope', async () => {
    const res = await http()
      .post('/api/v1/auth/otp/send')
      .send({ identifier: 42 })
      .expect(400);
    expect(res.body).toMatchObject({
      success: false,
      statusCode: 400,
      path: '/api/v1/auth/otp/send',
    });
    expect(res.body.message).toBeDefined();
    expect(Date.parse(res.body.timestamp)).not.toBeNaN();

    const missing = await http().get('/api/v1/nope').expect(404);
    expect(missing.body).toMatchObject({ success: false, statusCode: 404 });
  });
});
