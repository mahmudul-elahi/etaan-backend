import 'dotenv/config';
import { rmSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import sharp from 'sharp';
import { AppModule } from '@src/app.module.js';
import { configureApp } from '@src/core/config/app.setup.js';
import { env } from '@src/core/config/env.validation.js';
import { PrismaService } from '@src/core/database/prisma.service.js';
import type { Identifier } from '@src/core/identifier/identifier.js';
import type { BuiltInRole } from '@src/modules/staff/permissions.js';
import { OtpSender } from '@src/modules/auth/otp/otp-sender.js';
import { toFileId } from '@src/modules/media/media-id.js';
import { MediaFilesService } from '@src/modules/media/media-files.service.js';
import { MfaService, PasswordHasher } from '@nestjs/authentication';
import { totpCode, totpStep } from '../helpers/totp.js';

// ConfigModule reads the environment when app.module is imported, so set it before the imports run.
const { storageRoot } = await vi.hoisted(async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'etaan-store-'));
  if (process.env.MEDIA_DISK !== 's3') {
    process.env.MEDIA_DISK = 'local';
    process.env.MEDIA_LOCAL_ROOT = storageRoot;
  }
  // No storefront to refresh.
  process.env.STOREFRONT_URL = '';
  return { storageRoot };
});

/** Captures codes instead of sending them. */
class CapturingOtpSender extends OtpSender {
  readonly codes = new Map<string, string>();
  async send(to: Identifier, code: string) {
    this.codes.set(to.value, code);
  }
}

interface Answer {
  status: number;
  /** The answer's `data`; its shape is what the tests check. */
  data: any;
  error?: {
    code: string;
    message: string;
    fieldErrors?: Record<string, string[]>;
  };
}

const PASSWORD = 'e2e-password-1234';
const wrong = (code: string) => (code === '111111' ? '222222' : '111111');
const statuses = (answers: Answer[]) => answers.map(({ status }) => status);

describe('Storefront API (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const sender = new CapturingOtpSender();
  const run = Date.now().toString(36);
  const digits = String(Date.now()).slice(-7);
  const phone = `+880171${digits}`;
  const otherPhone = `+880181${digits}`;
  const email = `store-${run}@test.local`;
  const contacts = [phone, otherPhone, email];
  const staffEmail = (role: BuiltInRole) => `store-${role}-${run}@test.local`;
  const staff = new Map<BuiltInRole, { id: string; secret: string }>();
  const mediaIds: string[] = [];

  const call = async (
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    { body, token }: { body?: object; token?: string } = {},
  ): Promise<Answer> => {
    let req = request(app.getHttpServer())[method](`/api${path}`);
    if (token) req = req.set('Authorization', `Bearer ${token}`);
    const res = await (body ? req.send(body) : req);
    return { status: res.status, data: res.body.data, error: res.body.error };
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OtpSender)
      .useValue(sender)
      // Every request here comes from one IP.
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = configureApp(moduleRef.createNestApplication());
    // Listening, so requests sent at the same time share one server.
    await app.listen(0);
    prisma = app.get(PrismaService);
    const mfa = app.get(MfaService);
    for (const role of ['owner', 'viewer', 'support'] as const) {
      const { id } = await prisma.staff.create({
        data: {
          name: `E2E ${role}`,
          email: staffEmail(role),
          role,
          passwordHash: await new PasswordHasher().hash(PASSWORD),
        },
      });
      // As `npm run staff -- add` does. Confirmed with the previous step's code (one either side
      // is accepted), so the current one is still unused when the tests sign in.
      const { secret } = await mfa.enroll(id, staffEmail(role));
      const previous = totpCode(secret, totpStep(Date.now()) - 1);
      expect(await mfa.confirm(id, previous)).toBe(true);
      staff.set(role, { id, secret });
    }
  });

  afterAll(async () => {
    const own = { contains: run };
    await prisma.product.deleteMany({ where: { slug: own } });
    await prisma.category.deleteMany({ where: { path: own } });
    // The app's copy of the catalogue, and any other server's, is out of date now.
    await prisma.catalogState.update({
      where: { id: 1 },
      data: { revision: { increment: 1 } },
    });
    const files = mediaIds.flatMap((id) => toFileId(id) ?? []);
    if (files.length > 0)
      await app.get(MediaFilesService).delete(files, { force: true });
    const staffIds = [...staff.values()].map(({ id }) => id);
    await prisma.auditEntry.deleteMany({
      where: { actorId: { in: staffIds } },
    });
    const mine = { userId: { in: staffIds } };
    await prisma.mfaAuthenticator.deleteMany({ where: mine });
    await prisma.mfaFailure.deleteMany({ where: mine });
    await prisma.staff.deleteMany({ where: { id: { in: staffIds } } });
    await prisma.user.deleteMany({
      where: { OR: [{ phone: { in: contacts } }, { email }] },
    });
    await prisma.otpCode.deleteMany({
      where: { identifier: { in: contacts } },
    });
    await prisma.newsletterSubscriber.deleteMany({ where: { email } });
    await app.close();
    rmSync(storageRoot, { recursive: true, force: true });
  });

  describe('customers', () => {
    const sms = { channel: 'sms', phone };
    let tokens: { accessToken: string; refreshToken: string };

    it('sign in with a code that works once', async () => {
      const send = { body: { ...sms, purpose: 'login' } };
      expect(await call('post', '/auth/otp/send', send)).toMatchObject({
        status: 200,
        data: { resendAfter: env().OTP_RESEND_COOLDOWN_SECONDS },
      });
      const code = sender.codes.get(phone)!;

      // Too early for another one: no second message, and the first code still works.
      sender.codes.delete(phone);
      expect(await call('post', '/auth/otp/send', send)).toMatchObject({
        status: 429,
        error: { code: 'RATE_LIMITED' },
      });
      expect(sender.codes.has(phone)).toBe(false);

      const verify = (value: string) =>
        call('post', '/auth/otp/verify', {
          body: { ...sms, code: value, remember: false },
        });
      expect((await verify(wrong(code))).error?.code).toBe('OTP_INCORRECT');
      const signedIn = await verify(code);
      expect(signedIn).toMatchObject({
        status: 200,
        data: {
          isNew: true,
          user: { phone, phoneVerified: true, profileComplete: false },
          tokens: { remember: false },
        },
      });
      expect((await verify(code)).error?.code).toBe('OTP_INVALIDATED');
      tokens = signedIn.data.tokens;
    });

    it('get at most five codes an hour, whatever they are for', async () => {
      const contact = `store-codes-${run}@test.local`;
      contacts.push(contact);
      const minutesAgo = (minutes: number) =>
        new Date(Date.now() - minutes * 60_000);
      const old = (minutes: number, purpose: string) => ({
        identifier: contact,
        purpose,
        codeHash: 'x',
        createdAt: minutesAgo(minutes),
        expiresAt: minutesAgo(minutes - 10),
      });
      const send = () =>
        call('post', '/auth/otp/send', {
          body: { channel: 'email', email: contact, purpose: 'login' },
        });
      await prisma.otpCode.createMany({
        data: [
          ...[50, 40, 30].map((minutes) => old(minutes, 'login')),
          ...[20, 10].map((minutes) => old(minutes, 'verify')),
        ],
      });
      expect(await send()).toMatchObject({
        status: 429,
        error: { code: 'RATE_LIMITED' },
      });
      expect(sender.codes.has(contact)).toBe(false);

      // The oldest is more than an hour ago: there is room for one again.
      await prisma.otpCode.updateMany({
        where: { identifier: contact, createdAt: { lt: minutesAgo(45) } },
        data: { createdAt: minutesAgo(61) },
      });
      expect((await send()).status).toBe(200);
    });

    it('lose the code after five wrong guesses', async () => {
      const contact = { channel: 'sms', phone: otherPhone };
      await call('post', '/auth/otp/send', {
        body: { ...contact, purpose: 'login' },
      });
      const code = sender.codes.get(otherPhone)!;
      const codes = [];
      for (const guess of [...Array(5).fill(wrong(code)), code])
        codes.push(
          (
            await call('post', '/auth/otp/verify', {
              body: { ...contact, code: guess },
            })
          ).error?.code,
        );
      expect(codes).toEqual([
        ...Array(4).fill('OTP_INCORRECT'),
        'OTP_INVALIDATED',
        'OTP_INVALIDATED',
      ]);
    });

    it('fill in their profile and add an email', async () => {
      const token = tokens.accessToken;
      const saved = await call('patch', '/account/profile', {
        token,
        body: { firstName: ' রহিম ', lastName: "O'Neil" },
      });
      expect(saved.data.user.name).toBe("রহিম O'Neil");
      const refused = await call('patch', '/account/profile', {
        token,
        body: { firstName: '1', lastName: '' },
      });
      expect(refused.status).toBe(422);
      expect(Object.keys(refused.error!.fieldErrors!)).toEqual([
        'firstName',
        'lastName',
      ]);

      const taken = await call('post', '/account/contact/send', {
        token,
        body: sms,
      });
      expect(taken.error?.code).toBe('CONTACT_IN_USE');
      const contact = { channel: 'email', email };
      await call('post', '/account/contact/send', { token, body: contact });
      const code = sender.codes.get(email);
      // A code for adding a contact doesn't sign anyone in.
      const signIn = await call('post', '/auth/otp/verify', {
        body: { ...contact, code },
      });
      expect(signIn.error?.code).toBe('OTP_INVALIDATED');
      const verified = await call('post', '/account/contact/verify', {
        token,
        body: { ...contact, code },
      });
      expect(verified.data.user).toMatchObject({ email, emailVerified: true });
    });

    it('refresh from two tabs at once, and are out everywhere after signing out', async () => {
      const refresh = () =>
        call('post', '/auth/refresh', {
          body: { refreshToken: tokens.refreshToken },
        });
      const [first, second] = await Promise.all([refresh(), refresh()]);
      expect(first.status).toBe(200);
      expect(second.data.tokens.refreshToken).toBe(
        first.data.tokens.refreshToken,
      );
      const next = first.data.tokens;
      expect(
        (await call('get', '/auth/me', { token: next.accessToken })).status,
      ).toBe(200);
      // A customer is nobody to the console.
      expect(
        (await call('get', '/admin/auth/me', { token: next.accessToken }))
          .status,
      ).toBe(401);

      const out = await call('post', '/auth/logout', {
        body: { refreshToken: next.refreshToken, reason: 'user' },
      });
      expect(out.status).toBe(204);
      for (const { accessToken } of [tokens, next])
        expect(
          (await call('get', '/auth/me', { token: accessToken })).status,
        ).toBe(401);
    });
  });

  it('serves the public pages without a sign-in', async () => {
    const answers = await Promise.all(
      [
        '/content/home',
        '/content/navigation',
        '/catalog/categories/men/shirts',
        '/delivery/zones',
        '/catalog/products?pageSize=4',
        '/search?q=shirt',
      ].map((path) => call('get', path)),
    );
    expect(statuses(answers)).toEqual(Array(6).fill(200));
    expect(await call('get', '/catalog/products/no-such-thing')).toMatchObject({
      status: 404,
      error: { code: 'NOT_FOUND' },
    });
  });

  it('takes a newsletter address once, without saying whether it was known', async () => {
    const join = () =>
      call('post', '/newsletter/subscribe', { body: { email } });
    const [first, second] = [await join(), await join()];
    expect(first.status).toBeLessThan(300);
    expect(second).toEqual(first);
    expect(await prisma.newsletterSubscriber.count({ where: { email } })).toBe(
      1,
    );
  });

  describe('staff', () => {
    let owner: string;
    let viewer: string;
    let product: any;
    const slug = `e2e-shirt-${run}`;
    const draft = {
      name: 'E2E shirt',
      slug,
      description: 'A shirt.',
      categoryId: 'men/shirts',
      ageGroup: null,
      productType: 'shirt',
      fit: 'slim',
      season: null,
      status: 'draft',
      colours: ['white', 'navy'],
      sizes: ['XL', 'S'],
      price: 150_000,
      compareAtPrice: null,
      seoTitle: '',
      seoDescription: '',
      lowStockThreshold: 3,
      photos: [] as object[],
    };

    const passwordStep = async (role: BuiltInRole) => {
      const res = await call('post', '/admin/auth/login', {
        body: { email: staffEmail(role), password: PASSWORD },
      });
      expect(res.status).toBe(200);
      return res.data.challengeId as string;
    };
    const codeStep = (challengeId: string, code: string) =>
      call('post', '/admin/auth/verify-2fa', { body: { challengeId, code } });
    const signIn = async (role: BuiltInRole) => {
      const code = totpCode(staff.get(role)!.secret, totpStep(Date.now()));
      const res = await codeStep(await passwordStep(role), code);
      expect(res.status).toBe(200);
      return res.data.tokens.accessToken as string;
    };

    const upload = async (width: number, height: number) => {
      const bytes = await sharp({
        create: { width, height, channels: 3, background: '#7a2' },
      })
        .webp()
        .toBuffer();
      const announced = await call('post', '/admin/media/upload-url', {
        token: owner,
        body: {
          contentType: 'image/webp',
          bytes: bytes.length,
          width,
          height,
        },
      });
      const { mediaId, upload: target } = announced.data;
      expect(target.url).toBe(`/media/${mediaId}/upload`);
      mediaIds.push(mediaId);
      const confirm = () =>
        call('post', `/admin/media/${mediaId}/confirm`, { token: owner });
      expect((await confirm()).status).toBe(404);
      const put = (data: Buffer) =>
        call('put', `/admin/media/${mediaId}/upload`, {
          token: owner,
          body: { contentType: 'image/webp', data: data.toString('base64') },
        });
      expect((await put(Buffer.from('not a picture'))).status).toBe(422);
      expect((await put(bytes)).status).toBe(204);
      expect(statuses(await Promise.all([confirm(), confirm()]))).toEqual([
        200, 200,
      ]);
      const read = await call('get', `/media/${mediaId}`);
      expect(Buffer.from(read.data.data, 'base64').equals(bytes)).toBe(true);
      return mediaId;
    };

    beforeAll(async () => {
      [owner, viewer] = await Promise.all([signIn('owner'), signIn('viewer')]);
    });

    it('need the right password, then the right code', async () => {
      const refused = await call('post', '/admin/auth/login', {
        body: { email: staffEmail('support'), password: 'nope' },
      });
      expect(refused).toMatchObject({
        status: 401,
        error: { code: 'INVALID_CREDENTIALS' },
      });
      const challenge = await passwordStep('support');
      expect(
        (
          await call('post', '/admin/auth/verify-2fa', {
            body: { challengeId: challenge },
          })
        ).error?.code,
      ).toBe('VALIDATION_FAILED');
      // Not six digits: refused, but not counted as a try.
      expect((await codeStep(challenge, '00000')).error?.code).toBe(
        'VALIDATION_FAILED',
      );

      const secret = staff.get('support')!.secret;
      const now = totpStep(Date.now());
      const valid = [-2, -1, 0, 1, 2].map((d) => totpCode(secret, now + d));
      const guess = [
        '000001',
        '000002',
        '000003',
        '000004',
        '000005',
        '000006',
      ].find((code) => !valid.includes(code))!;
      const answers = [];
      for (let i = 0; i < 6; i++)
        answers.push((await codeStep(challenge, guess)).error?.code);
      expect(answers).toEqual([
        ...Array(4).fill('CODE_WRONG'),
        'CODE_TOO_MANY',
        'CHALLENGE_EXPIRED',
      ]);
    });

    it('cannot use an authenticator code twice', async () => {
      const challenge = await passwordStep('support');
      const code = totpCode(staff.get('support')!.secret, totpStep(Date.now()));
      expect((await codeStep(challenge, code)).status).toBe(200);
      const again = await codeStep(await passwordStep('support'), code);
      expect(again.error?.code).toBe('CODE_WRONG');
    });

    it('may only do what their role allows', async () => {
      const refused = await Promise.all([
        call('post', '/admin/products', { token: viewer, body: draft }),
        call('get', '/admin/audit', { token: viewer }),
      ]);
      expect(statuses(refused)).toEqual([403, 403]);
      expect(
        (await call('get', '/admin/products', { token: viewer })).status,
      ).toBe(200);
      expect((await call('get', '/admin/products')).status).toBe(401);
    });

    it.each([
      ['categoryId', 'juniors/boys'],
      ['fit', 'tight'],
      ['colours', ['red']],
      ['sizes', ['40']],
      ['ageGroup', 'juniors/boys'],
      ['status', 'active'], // no photos yet
    ])('cannot save a product with %s %j', async (field, value) => {
      const res = await call('post', '/admin/products', {
        token: owner,
        body: { ...draft, [field]: value },
      });
      expect(res.status).toBe(422);
      expect(res.error?.fieldErrors).toHaveProperty(
        field === 'status' ? 'photos' : field,
      );
    });

    it('create a product and publish it', async () => {
      const token = owner;
      const white = await upload(300, 400);
      const navy = await upload(301, 400);
      const photos = [
        { mediaId: white, colour: 'white', alt: 'White' },
        { mediaId: navy, colour: 'navy', alt: 'Navy' },
      ];
      const created = await call('post', '/admin/products', {
        token,
        body: { ...draft, photos },
      });
      expect(created).toMatchObject({
        status: 201,
        data: { sizes: ['S', 'XL'], deletable: true, version: 1 },
      });
      const { id } = created.data as { id: string };
      const taken = await call('post', '/admin/products', {
        token,
        body: draft,
      });
      expect(taken).toMatchObject({
        status: 409,
        error: { code: 'SLUG_TAKEN' },
      });
      expect((await call('get', `/catalog/products/${slug}`)).status).toBe(404);

      const save = (body: object) =>
        call('patch', `/admin/products/${id}`, {
          token,
          body: { ...draft, status: 'active', photos, ...body },
        });
      const published = await save({ version: 1 });
      expect(published.data).toMatchObject({ version: 2, deletable: false });
      const live = await call('get', `/catalog/products/${slug}`);
      expect(live.data.colours[1].images[0].src).toBe(`/media/${navy}`);

      // Three saves of the same version: one wins.
      const saves = await Promise.all(
        ['Shirt A', 'Shirt B', 'Shirt C'].map((name) =>
          save({ name, version: 2 }),
        ),
      );
      expect(saves.filter(({ status }) => status === 200)).toHaveLength(1);
      expect(
        saves.filter(({ error }) => error?.code === 'VERSION_CONFLICT'),
      ).toHaveLength(2);

      const moved = await save({ slug: `${slug}-b`, version: 3 });
      expect(moved.data.formerSlugs).toEqual([slug]);
      product = moved.data;
    });

    it('never lose a stock change to someone else’s', async () => {
      const set = (from: number, to: number) =>
        call('patch', `/admin/products/${product.id}/stock`, {
          token: owner,
          body: { changes: [{ colour: 'navy', size: 'S', from, to }] },
        });
      expect((await set(0, 7)).status).toBe(200);
      const race = await Promise.all([set(7, 8), set(7, 9), set(7, 10)]);
      expect(race.filter(({ status }) => status === 200)).toHaveLength(1);
      expect(
        race.filter(({ error }) => error?.code === 'STOCK_CHANGED'),
      ).toHaveLength(2);
      const stock = await call(
        'get',
        `/catalog/products/${product.slug}/availability`,
      );
      const status = new Map(
        stock.data.map((sku: any) => [sku.skuId, sku.stock.status]),
      );
      expect(status.get(`${product.id}-navy-S`)).toBe('in_stock');
      expect(status.get(`${product.id}-white-S`)).toBe('out');
    });

    it('duplicate products, and delete only drafts', async () => {
      const token = owner;
      const copy = await call(
        'post',
        `/admin/products/${product.id}/duplicate`,
        { token },
      );
      expect(copy).toMatchObject({
        status: 201,
        data: { slug: `${product.slug}-copy`, status: 'draft' },
      });
      expect(copy.data.stock.every(({ qty }: any) => qty === 0)).toBe(true);
      expect(
        (await call('delete', `/admin/products/${copy.data.id}`, { token }))
          .status,
      ).toBe(204);
      expect(
        (await call('delete', `/admin/products/${product.id}`, { token })).error
          ?.code,
      ).toBe('NOT_DELETABLE');
    });

    it('rename a category; its products follow', async () => {
      const token = owner;
      const category = `e2e-${run}`;
      const texts = {
        name: 'E2E category',
        description: '',
        seoTitle: '',
        seoDescription: '',
      };
      const setCategory = (categoryId: string) =>
        call('post', '/admin/products/bulk', {
          token,
          body: { action: 'setCategory', ids: [product.id], categoryId },
        });
      const created = await call('post', '/admin/categories', {
        token,
        body: {
          ...texts,
          slug: category,
          parentId: 'women/topwear',
          sizeSet: 'women-tops',
        },
      });
      expect(created).toMatchObject({ status: 201, data: { hidden: true } });

      expect((await setCategory('juniors/boys')).status).toBe(422);
      expect(
        (await setCategory(`women/${category}`)).data.updated,
      ).toHaveLength(1);
      const path = `/admin/categories/women/${category}`;
      expect((await call('delete', path, { token })).error?.code).toBe(
        'NOT_EMPTY',
      );
      const renamed = await call('patch', path, {
        token,
        body: { ...texts, slug: `${category}-x`, hidden: false, version: 1 },
      });
      expect(renamed.data).toMatchObject({
        id: `women/${category}-x`,
        formerPaths: [`women/${category}`],
        productCount: 1,
      });
      const followed = await call('get', `/admin/products/${product.id}`, {
        token,
      });
      expect(followed.data).toMatchObject({
        categoryId: `women/${category}-x`,
        sizes: ['XS', 'S', 'M', 'L', 'XL'],
      });

      await setCategory('women/tops');
      expect((await call('delete', `${path}-x`, { token })).status).toBe(204);
    });

    it('leave a history, and archived products leave the shop', async () => {
      const token = owner;
      await call('post', '/admin/products/bulk', {
        token,
        body: { action: 'archive', ids: [product.id] },
      });
      expect(
        (await call('get', `/catalog/products/${product.slug}`)).status,
      ).toBe(404);
      const history = await call(
        'get',
        `/admin/audit?entity=product&entityId=${product.id}`,
        { token },
      );
      expect(history.data.items[0]).toMatchObject({
        action: 'changedStatus',
        actor: { name: 'E2E owner' },
      });
      const overview = (
        await call('get', '/admin/overview?range=30d', { token })
      ).data;
      expect(overview.revenue).toHaveLength(30);
      for (const line of overview.lowStock) {
        expect(line.threshold).toBeGreaterThanOrEqual(line.left);
        expect(line.left).toBeGreaterThan(0);
      }
    });

    it('count the whole catalogue in the list summary, whatever the filters', async () => {
      const list = (query: string) =>
        call('get', `/admin/products${query}`, { token: owner });
      const [all, active, low, out, filtered] = await Promise.all([
        list(''),
        list('?status=active'),
        list('?stock=low'),
        list('?stock=out'),
        list(`?q=${slug}`),
      ]);
      expect(all.data.summary).toEqual({
        total: all.data.total,
        active: active.data.total,
        lowStock: low.data.total,
        outOfStock: out.data.total,
      });
      expect(filtered.data.summary).toEqual(all.data.summary);
    });

    it('save "system" as a theme', async () => {
      const saved = await call('patch', '/admin/me/preferences', {
        token: viewer,
        body: { theme: 'system' },
      });
      expect(saved.data.staff.theme).toBe('system');
      expect(
        (await call('get', '/admin/auth/me', { token: viewer })).data.staff
          .theme,
      ).toBe('system');
      expect(
        (
          await call('patch', '/admin/me/preferences', {
            token: viewer,
            body: { theme: 'sepia' },
          })
        ).status,
      ).toBe(422);
    });
  });
});
