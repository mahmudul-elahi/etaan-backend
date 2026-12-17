import 'dotenv/config';
import { Test } from '@nestjs/testing';
import {
  ServiceUnavailableException,
  type INestApplication,
} from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { ThrottlerGuard } from '@nestjs/throttler';
import { AppModule } from '@src/app.module.js';
import { configureApp } from '@src/core/config/app.setup.js';
import { env } from '@src/core/config/env.validation.js';
import type { Identifier } from '@src/core/identifier/identifier.js';
import { setupSwagger } from '@src/core/config/swagger.setup.js';
import { PrismaService } from '@src/core/database/prisma.service.js';
import { OtpSender } from '@src/modules/auth/otp/otp-sender.js';

// ConfigModule reads the environment when app.module is imported, so set it before the imports run.
const { adminPhone } = vi.hoisted(() => {
  const adminPhone = `+1555${String(Date.now()).slice(-7)}`;
  process.env.ADMIN_IDENTIFIERS = adminPhone;
  return { adminPhone };
});

/** Captures codes instead of sending them. */
class CapturingOtpSender extends OtpSender {
  readonly codes = new Map<string, string>();
  async send(to: Identifier, code: string) {
    this.codes.set(to.value, code);
  }
}

describe('OTP sign-in (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const sender = new CapturingOtpSender();
  const run = Date.now();
  const userEmail = `user-${run}@test.local`;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OtpSender)
      .useValue(sender)
      // Per-IP limits are covered in their own test below; every request here comes from one IP.
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = configureApp(moduleRef.createNestApplication());
    setupSwagger(app);
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.user.deleteMany({
      where: { OR: [{ email: userEmail }, { phone: adminPhone }] },
    });
    await prisma.otpCode.deleteMany({
      where: { identifier: { in: [userEmail, adminPhone] } },
    });
    await app.close();
  });

  const signIn = async (identifier: string, key: string) => {
    await request(app.getHttpServer())
      .post('/api/v1/auth/otp/send')
      .send({ identifier })
      .expect(200);
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/otp/verify')
      .send({ identifier, code: sender.codes.get(key) })
      .expect(200);
    return res.body.data as {
      accessToken: string;
      refreshToken: string;
      user: { id: string; role: string };
    };
  };

  it('rejects an invalid identifier', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/auth/otp/send')
      .send({ identifier: 'nope' })
      .expect(400);
  });

  it('registers on first sign-in, then signs the same user in', async () => {
    const first = await signIn(userEmail.toUpperCase(), userEmail);
    expect(first.user.role).toBe('USER');
    // Exactly one account was created for this email.
    expect(await prisma.user.count({ where: { email: userEmail } })).toBe(1);

    const me = await request(app.getHttpServer())
      .get('/api/v1/user/me')
      .set('Authorization', `Bearer ${first.accessToken}`)
      .expect(200);
    expect(me.body.data.email).toBe(userEmail);

    // A regular user can't reach admin routes.
    await request(app.getHttpServer())
      .get('/api/v1/admin/users')
      .set('Authorization', `Bearer ${first.accessToken}`)
      .expect(403);

    // Refresh tokens rotate; logout revokes.
    const refreshed = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: first.refreshToken })
      .expect(200);
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: first.refreshToken })
      .expect(401);
    await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .send({ refreshToken: refreshed.body.data.refreshToken })
      .expect(204);
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: refreshed.body.data.refreshToken })
      .expect(401);
  });

  it('enforces the resend cooldown', async () => {
    const identifier = `cooldown-${run}@test.local`;
    await request(app.getHttpServer())
      .post('/api/v1/auth/otp/send')
      .send({ identifier })
      .expect(200);
    await request(app.getHttpServer())
      .post('/api/v1/auth/otp/send')
      .send({ identifier })
      .expect(429);
    await prisma.otpCode.deleteMany({ where: { identifier } });
  });

  it('rejects a wrong code, and a code used twice', async () => {
    const identifier = `twice-${run}@test.local`;
    await request(app.getHttpServer())
      .post('/api/v1/auth/otp/send')
      .send({ identifier })
      .expect(200);
    const code = sender.codes.get(identifier)!;
    const wrong = code === '000000' ? '111111' : '000000';
    await request(app.getHttpServer())
      .post('/api/v1/auth/otp/verify')
      .send({ identifier, code: wrong })
      .expect(401);
    await request(app.getHttpServer())
      .post('/api/v1/auth/otp/verify')
      .send({ identifier, code })
      .expect(200);
    await request(app.getHttpServer())
      .post('/api/v1/auth/otp/verify')
      .send({ identifier, code })
      .expect(401);
    await prisma.user.deleteMany({ where: { email: identifier } });
    await prisma.otpCode.deleteMany({ where: { identifier } });
  });

  it('locks a code after too many wrong guesses', async () => {
    const identifier = `guess-${run}@test.local`;
    await request(app.getHttpServer())
      .post('/api/v1/auth/otp/send')
      .send({ identifier })
      .expect(200);
    const code = sender.codes.get(identifier)!;
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      await request(app.getHttpServer())
        .post('/api/v1/auth/otp/verify')
        .send({ identifier, code: wrong })
        .expect(401);
    }
    await request(app.getHttpServer())
      .post('/api/v1/auth/otp/verify')
      .send({ identifier, code })
      .expect(401);
    await prisma.otpCode.deleteMany({ where: { identifier } });
  });

  it('lets an admin from ADMIN_IDENTIFIERS sign in by phone and list users', async () => {
    const admin = await signIn(adminPhone, adminPhone);
    expect(admin.user.role).toBe('ADMIN');
    // Admins can use the user area too.
    await request(app.getHttpServer())
      .get('/api/v1/user/me')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    const list = await request(app.getHttpServer())
      .get('/api/v1/admin/users')
      .query({ search: adminPhone.slice(1), limit: 5 })
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    expect(list.body.data.items.map((u: { phone: string }) => u.phone)).toEqual(
      [adminPhone],
    );
    expect(list.body.data.meta).toMatchObject({ total: 1, page: 1, limit: 5 });
  });

  it('signs in with a local Bangladeshi number, stored as +880', async () => {
    const local = `017${String(run).slice(-8)}`;
    const e164 = `+880${local.slice(1)}`;
    try {
      const res = await signIn(local, e164);
      expect((res.user as unknown as { phone: string }).phone).toBe(e164);
      // The same person typing the number another way signs in to the same account.
      await prisma.otpCode.deleteMany({ where: { identifier: e164 } });
      const again = await signIn(
        `+880 ${local.slice(1, 5)}-${local.slice(5)}`,
        e164,
      );
      expect(again.user.id).toBe(res.user.id);
    } finally {
      await prisma.user.deleteMany({ where: { phone: e164 } });
      await prisma.otpCode.deleteMany({ where: { identifier: e164 } });
    }
  });

  it('serves the OpenAPI document with the auth routes', async () => {
    const res = await request(app.getHttpServer())
      .get('/docs-json')
      .expect(200);
    expect(Object.keys(res.body.paths)).toEqual(
      expect.arrayContaining([
        '/api/v1/auth/otp/send',
        '/api/v1/auth/otp/verify',
        '/api/v1/user/me',
        '/api/v1/admin/users',
      ]),
    );
    const body =
      res.body.paths['/api/v1/auth/otp/verify'].post.requestBody.content[
        'application/json'
      ].schema;
    expect(JSON.stringify(body)).toContain('identifier');
  });

  it('lets the user retry at once when the code could not be delivered', async () => {
    const identifier = `undelivered-${run}@test.local`;
    const send = vi
      .spyOn(sender, 'send')
      .mockRejectedValueOnce(new ServiceUnavailableException());
    await request(app.getHttpServer())
      .post('/api/v1/auth/otp/send')
      .send({ identifier })
      .expect(503);
    await request(app.getHttpServer())
      .post('/api/v1/auth/otp/send')
      .send({ identifier })
      .expect(200);
    send.mockRestore();
    await prisma.otpCode.deleteMany({ where: { identifier } });
  });

  it('answers 401 without a token', async () => {
    await request(app.getHttpServer()).get('/api/v1/user/me').expect(401);
  });
});

describe('OTP rate limit per IP (e2e)', () => {
  it('answers 429 after OTP_SEND_PER_MINUTE code requests a minute', async () => {
    const limit = env().OTP_SEND_PER_MINUTE;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OtpSender)
      .useValue(new CapturingOtpSender())
      .compile();
    const app = configureApp(moduleRef.createNestApplication());
    setupSwagger(app);
    await app.init();
    const prisma = app.get(PrismaService);
    const ids = Array.from(
      { length: limit + 1 },
      (_, i) => `ip-${Date.now()}-${i}@test.local`,
    );
    try {
      for (const identifier of ids.slice(0, limit)) {
        await request(app.getHttpServer())
          .post('/api/v1/auth/otp/send')
          .send({ identifier })
          .expect(200);
      }
      await request(app.getHttpServer())
        .post('/api/v1/auth/otp/send')
        .send({ identifier: ids[limit] })
        .expect(429);
    } finally {
      await prisma.otpCode.deleteMany({ where: { identifier: { in: ids } } });
      // Booting the app ran AdminBootstrapService again, which re-created the test admin.
      await prisma.user.deleteMany({ where: { phone: adminPhone } });
      await app.close();
    }
  });
});
