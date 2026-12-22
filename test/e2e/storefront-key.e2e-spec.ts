import 'dotenv/config';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '@src/app.module.js';
import { configureApp } from '@src/core/config/app.setup.js';
import { createOpenApiDocument } from '@src/core/config/swagger.setup.js';
import { isStoreUrl } from '@src/core/store-api/store-url.js';

// ConfigModule reads the environment when app.module is imported, so set it before the imports run.
const KEY = vi.hoisted(() => {
  const key = 'e2e-storefront-key-'.padEnd(40, 'k');
  process.env.STOREFRONT_API_KEY = key;
  process.env.STOREFRONT_ORIGINS = '';
  return key;
});

const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;

describe('With STOREFRONT_API_KEY set (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = configureApp(moduleRef.createNestApplication());
    await app.listen(0);
  });

  afterAll(() => app.close());

  it('refuses every storefront call without the key', async () => {
    const routes = Object.entries(createOpenApiDocument(app).paths)
      .filter(([path]) => isStoreUrl(path))
      .flatMap(([path, item]) =>
        METHODS.filter((method) => item[method]).map((method) => ({
          method,
          path: path.replaceAll(/\{\w+\}/g, 'x'),
        })),
      );
    expect(routes.length).toBeGreaterThan(50);

    const allowed = [];
    for (const { method, path } of routes)
      for (const headers of [
        { 'x-storefront-key': `${KEY}x` },
        { origin: 'http://localhost:3000' },
      ]) {
        const { status, body } = await request(app.getHttpServer())
          [method](path)
          .set(headers);
        if (status !== 403 || body.error?.code !== 'FORBIDDEN')
          allowed.push(`${method} ${path}: ${status}`);
      }
    expect(allowed).toEqual([]);
  });

  it('answers with it', async () => {
    await request(app.getHttpServer())
      .get('/api/time')
      .set('x-storefront-key', KEY)
      .expect(200);
  });

  it('reads the big body of a photo only from the storefront', async () => {
    const upload = () =>
      request(app.getHttpServer())
        .put('/api/admin/media/x/upload')
        .send({ contentType: 'image/webp', data: 'a'.repeat(1_000_000) });
    expect((await upload()).status).toBe(413);
    // Read, and then refused for want of a signed-in staff member.
    expect((await upload().set('x-storefront-key', KEY)).status).toBe(401);
  });
});
