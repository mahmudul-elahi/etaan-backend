import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { Test } from '@nestjs/testing';
import sharp from 'sharp';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '@src/app.module.js';
import { configureApp } from '@src/core/config/app.setup.js';
import { env } from '@src/core/config/env.validation.js';
import { PrismaService } from '@src/core/database/prisma.service.js';
import type { Identifier } from '@src/core/identifier/identifier.js';
import { OtpSender } from '@src/modules/auth/otp/otp-sender.js';
import { hashSession } from '@src/modules/store-auth/shopper.guard.js';

const SHOP = 'https://shop.test';
const CODE = '135790';
const PASSWORD = 'e2e-password-1234';

// ConfigModule reads the environment when app.module is imported, so set it before the imports run.
const KEY = vi.hoisted(() => {
  const key = 'e2e-storefront-key-'.padEnd(40, 'k');
  process.env.STOREFRONT_API_KEY = key;
  process.env.STOREFRONT_ORIGINS = 'https://shop.test, http://localhost:3000';
  process.env.STOREFRONT_URL = '';
  process.env.STAFF_DEV_CODE = '135790';
  process.env.MEDIA_DISK = 'local';
  process.env.MEDIA_DIRECT_UPLOAD = 'false';
  return key;
});

/** Captures codes instead of sending them. */
class CapturingOtpSender extends OtpSender {
  readonly codes = new Map<string, string>();
  async send(to: Identifier, code: string) {
    this.codes.set(to.value, code);
  }
}

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
interface StoredCookie {
  value: string;
  path: string;
  attributes: string;
}

describe('A browser on the shop (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const otp = new CapturingOtpSender();
  const run = randomUUID().slice(0, 8);
  const phone = `+88019${String(Date.now()).slice(-8)}`;
  const staffEmail = `browser-${run}@test.local`;
  const carts: string[] = [];
  let ip = 0;

  /** Keeps cookies as a browser does. The staff API is at /admin/api there: nginx maps it. */
  class Page {
    readonly cookies = new Map<string, StoredCookie>();
    // Each visitor has an address of their own, so tests don't use up each other's limits.
    readonly address = `10.1.${run.charCodeAt(0)}.${++ip}`;

    async call(
      method: Method,
      path: string,
      body?: object,
      headers: Record<string, string> = {},
    ) {
      const sent = [...this.cookies]
        .filter(([, cookie]) => `${path}/`.startsWith(cookie.path))
        .map(([name, { value }]) => `${name}=${value}`);
      const req = request(app.getHttpServer())
        [method](path.replace(/^\/admin\/api\//, '/api/admin/'))
        .redirects(0)
        .set({ 'x-forwarded-for': this.address, origin: SHOP, ...headers });
      if (sent.length > 0) req.set('cookie', sent.join('; '));
      const res = await (body ? req.send(body) : req);
      const set = (res.headers['set-cookie'] ?? []) as unknown as string[];
      for (const line of set) {
        const [, name, value, attributes] = /^([^=]+)=([^;]*);?(.*)$/.exec(
          line,
        )!;
        const path = /path=([^;]+)/i.exec(attributes!)![1]!;
        if (/max-age=0/i.test(attributes!)) this.cookies.delete(name!);
        else
          this.cookies.set(name!, {
            value: value!,
            path,
            attributes: attributes!,
          });
      }
      const cart = this.cookies.get('cart_sid');
      if (cart) carts.push(cart.value);
      return res;
    }

    value = (name: string) => this.cookies.get(name)?.value;
  }

  const signIn = async (page: Page, remember = true) => {
    const contact = { channel: 'sms', phone };
    await prisma.otpCode.deleteMany({ where: { identifier: phone } });
    await page
      .call('post', '/api/auth/otp/send', { ...contact, purpose: 'login' })
      .then(({ status }) => expect(status).toBe(200));
    return page.call('post', '/api/auth/otp/verify', {
      ...contact,
      code: otp.codes.get(phone),
      remember,
    });
  };

  const staffSignIn = async (page: Page) => {
    const login = await page.call('post', '/admin/api/auth/login', {
      email: staffEmail,
      password: PASSWORD,
    });
    expect(login.body).toEqual({ data: { next: '2fa' } });
    return page.call('post', '/admin/api/auth/verify-2fa', { code: CODE });
  };

  /** The access token's quarter of an hour is over. */
  const expire = (page: Page, name: string) => page.cookies.delete(name);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OtpSender)
      .useValue(otp)
      .compile();
    app = configureApp(moduleRef.createNestApplication());
    // As behind nginx, for the visitors' addresses.
    app.getHttpAdapter().getInstance().set('trust proxy', 'loopback');
    await app.listen(0);
    prisma = app.get(PrismaService);
    await prisma.staff.create({
      data: {
        name: 'E2E browser',
        email: staffEmail,
        role: 'owner',
        passwordHash: await new PasswordHasher().hash(PASSWORD),
      },
    });
  });

  afterAll(async () => {
    const { id: actorId } = await prisma.staff.findUniqueOrThrow({
      where: { email: staffEmail },
    });
    const hashes = carts.map(hashSession);
    await prisma.checkout.deleteMany({
      where: { sessionHash: { in: hashes } },
    });
    await prisma.cart.deleteMany({ where: { sessionHash: { in: hashes } } });
    await prisma.auditEntry.deleteMany({ where: { actorId } });
    await prisma.mediaFile.deleteMany({
      where: { width: 301, height: 401, name: { startsWith: 'med_' } },
    });
    await prisma.staff.delete({ where: { id: actorId } });
    await prisma.user.deleteMany({ where: { phone } });
    await app.close();
  });

  describe('customers', () => {
    it('sign in with cookies, and never see a token', async () => {
      const page = new Page();
      const nobody = await page.call('get', '/api/auth/me');
      expect(nobody.body).toEqual({ data: { user: null, session: null } });

      const { status, body, headers } = await signIn(page);
      expect(status).toBe(200);
      expect(Object.keys(body.data).sort()).toEqual(['isNew', 'user']);
      expect(headers['cache-control']).toBe('no-store');
      expect(page.cookies.get('at')).toMatchObject({ path: '/' });
      expect(page.cookies.get('at')!.attributes).toMatch(
        /HttpOnly; Secure; SameSite=Lax/,
      );
      expect(page.cookies.get('rt')).toMatchObject({ path: '/api/auth' });
      expect(page.cookies.get('rt')!.attributes).toMatch(
        /Max-Age=\d+.*HttpOnly; Secure; SameSite=Strict/,
      );
      expect(page.cookies.get('sx')!.attributes).not.toContain('HttpOnly');
      expect(Number(page.value('sx'))).toBeGreaterThan(Date.now());

      const me = await page.call('get', '/api/auth/me');
      expect(me.body.data.user.phone).toBe(phone);
    });

    it('stay signed in only as long as the browser without "remember me"', async () => {
      const page = new Page();
      await signIn(page, false);
      expect(page.cookies.get('rt')!.attributes).not.toMatch(/max-age/i);
      expect(page.cookies.get('at')!.attributes).toMatch(/max-age/i);
    });

    it('renew the sign-in, and end it', async () => {
      const page = new Page();
      await signIn(page);
      expire(page, 'at');
      for (const path of ['/api/auth/me', '/api/cart', '/api/orders']) {
        const { status, body } = await page.call('get', path);
        expect([path, status, body.error.code]).toEqual([
          path,
          401,
          'TOKEN_EXPIRED',
        ]);
      }
      const renewed = await page.call('post', '/api/auth/refresh');
      expect([renewed.status, renewed.text]).toEqual([204, '']);
      expect((await page.call('get', '/api/auth/me')).status).toBe(200);

      const old = page.value('rt');
      const left = await page.call('post', '/api/auth/logout', {
        reason: 'user',
      });
      expect(left.status).toBe(204);
      expect([...page.cookies.keys()]).toEqual([]);

      // Whoever kept the cookie has nothing.
      page.cookies.set('rt', {
        value: old!,
        path: '/api/auth',
        attributes: '',
      });
      const again = await page.call('post', '/api/auth/refresh');
      expect(again.body.error.code).toBe('UNAUTHENTICATED');
      expect(page.value('rt')).toBeUndefined();
    });

    it('come back to the page they wanted, and to no other site', async () => {
      const page = new Page();
      const go = async (returnTo: string) =>
        (
          await page.call(
            'get',
            `/api/auth/refresh?${new URLSearchParams({ returnTo })}`,
          )
        ).headers.location;
      expect(await go('/account?tab=1')).toBe(
        '/login?returnTo=%2Faccount%3Ftab%3D1',
      );
      await signIn(page);
      expect(await go('/account?tab=1')).toBe('/account?tab=1');
      for (const elsewhere of [
        'https://evil.test',
        '//evil.test',
        '/\\evil.test',
        '/\t/evil.test',
      ])
        expect(await go(elsewhere)).toBe('/');
      page.cookies.set('rt', {
        value: 'x'.repeat(43),
        path: '/api/auth',
        attributes: '',
      });
      expect(await go('/account')).toBe(
        '/login?returnTo=%2Faccount&reason=expired',
      );
      expect(page.value('sx')).toBeUndefined();
    });
  });

  describe('what a browser may not do', () => {
    it('change something from another site', async () => {
      const page = new Page();
      const from = (headers: Record<string, string>) =>
        page
          .call('post', '/api/cart/items', { skuId: 'x', qty: 1 }, headers)
          .then(({ status }) => status);
      expect(await from({ origin: 'https://evil.test' })).toBe(403);
      expect(await from({ origin: 'https://shop.test.evil.test' })).toBe(403);
      expect(await from({ origin: '', 'sec-fetch-site': 'cross-site' })).toBe(
        403,
      );
      expect(
        await from({ origin: '', 'sec-fetch-site': 'same-origin' }),
      ).not.toBe(403);
      expect(await from({ origin: 'http://localhost:3000' })).not.toBe(403);
    });

    it('speak for someone else in the headers of the server', async () => {
      const owner = new Page();
      await signIn(owner);
      const page = new Page();
      const token = `Bearer ${owner.value('at')}`;
      const me = await page.call('get', '/api/auth/me', undefined, {
        authorization: token,
      });
      expect(me.body.data.user).toBeNull();
      const wrongKey = await page.call('get', '/api/auth/me', undefined, {
        authorization: token,
        'x-storefront-key': `${KEY}x`,
      });
      expect(wrongKey.status).toBe(403);
      // The storefront's server still can, for its pages.
      const server = await page.call('get', '/api/auth/me', undefined, {
        authorization: token,
        'x-storefront-key': KEY,
      });
      expect(server.body.data.user.phone).toBe(phone);
    });

    it('ask without end', async () => {
      const page = new Page();
      const track = (orderNumber: string) =>
        page.call('post', '/api/orders/track', { orderNumber, phone });
      const statuses = [];
      for (let n = 0; n < 6; n++)
        statuses.push((await track('ET-00000000')).status);
      expect(statuses).toEqual([404, 404, 404, 404, 404, 429]);
      const refused = await track('ET-00000000');
      expect(refused.body.error.code).toBe('RATE_LIMITED');
      expect(Number(refused.headers['retry-after'])).toBeGreaterThan(500);
      // Another number, until the address has had its ten.
      expect((await track('ET-00000001')).status).toBe(404);
    });
  });

  it('keeps a bag in its cookie, up to the checkout', async () => {
    const page = new Page();
    const empty = await page.call('get', '/api/cart');
    expect(empty.body.data.lines).toEqual([]);
    expect((await page.call('get', '/api/cart/count')).body.data).toEqual({
      count: 0,
    });
    expect(page.cookies.size).toBe(0);

    const sku = await prisma.productSku.findFirstOrThrow({
      where: { qty: { gt: 5 }, product: { status: 'active' } },
    });
    const skuId = `${sku.productId}-${sku.colour}-${sku.size}`;
    const added = await page.call('post', '/api/cart/items', { skuId, qty: 1 });
    expect(added.status).toBe(200);
    expect(page.cookies.get('cart_sid')!.attributes).toContain('HttpOnly');
    expect(page.cookies.get('cart_has')).toMatchObject({ value: '1' });
    expect((await page.call('get', '/api/cart')).body.data.lines).toHaveLength(
      1,
    );

    env().ORDERS_OPEN = false;
    const paused = await page.call('post', '/api/checkout/sessions');
    env().ORDERS_OPEN = true;
    expect(paused.status).toBe(409);
    expect(paused.body.error.code).toBe('ORDERS_PAUSED');

    const started = await page.call('post', '/api/checkout/sessions');
    expect(started.body.data).toEqual({
      id: expect.any(String),
      step: 'address',
      orderId: null,
    });
    const path = `/api/checkout/${started.body.data.id}`;
    const saved = await page.call('put', `${path}/address`, {
      name: 'Test Customer',
      phone,
      email: null,
      divisionCode: 'dhaka',
      districtCode: 'dhaka',
      area: 'Dhanmondi',
      street: 'House 1, Road 2',
      note: '',
    });
    expect(saved.status).toBe(200);
    expect(saved.text).not.toContain('Dhanmondi');
    expect((await page.call('get', path)).body.data.step).toBe('payment');
    expect((await new Page().call('get', path)).status).toBe(404);
  });

  it('tells whether a page exists', async () => {
    const page = new Page();
    const { slug } = await prisma.product.findFirstOrThrow({
      where: { status: 'active' },
    });
    const status = async (path: string) =>
      (await page.call('get', `/api/catalog-exists/${path}`)).status;
    expect(await status(`p/${slug}`)).toBe(204);
    expect(await status('p/no-such-product')).toBe(404);
    expect(await status('c/men/shirts')).toBe(204);
    expect(await status('c/men/nothing')).toBe(404);
    expect(await status('x/men')).toBe(404);
  });

  describe('staff', () => {
    it('sign in with cookies that only the console gets', async () => {
      const page = new Page();
      const { status, body } = await staffSignIn(page);
      expect(status).toBe(200);
      expect(Object.keys(body.data)).toEqual(['staff']);
      expect([...page.cookies.keys()].sort()).toEqual([
        '__Secure-adm_at',
        '__Secure-adm_rt',
        '__Secure-adm_sx',
      ]);
      for (const { path, attributes } of page.cookies.values()) {
        expect(path).toBe('/admin');
        expect(attributes).toMatch(/Secure; SameSite=Strict/);
      }
      // The audit log has the visitor's address, not one that the browser made up.
      const audit = await page.call('get', '/admin/api/audit', undefined, {
        'x-client-ip': '1.2.3.4',
      });
      expect(audit.body.data.items[0]).toMatchObject({
        action: 'signedIn',
        ip: page.address,
      });

      expire(page, '__Secure-adm_at');
      const late = await page.call('get', '/admin/api/overview');
      expect(late.body.error.code).toBe('TOKEN_EXPIRED');
      const back = await page.call(
        'get',
        '/admin/api/auth/refresh?returnTo=%2Fadmin%2Forders',
      );
      expect([back.status, back.headers.location]).toEqual([
        303,
        '/admin/orders',
      ]);
      expect((await page.call('get', '/admin/api/overview')).status).toBe(200);

      const left = await page.call('post', '/admin/api/auth/logout', {
        reason: 'user',
      });
      expect([left.status, page.cookies.size]).toEqual([204, 0]);
    });

    it('start again after a wrong code too many', async () => {
      const page = new Page();
      const code = () =>
        page.call('post', '/admin/api/auth/verify-2fa', { code: '000000' });
      expect((await code()).body.error.code).toBe('CHALLENGE_EXPIRED');
      await page.call('post', '/admin/api/auth/login', {
        email: staffEmail,
        password: PASSWORD,
      });
      for (let n = 0; n < 4; n++)
        expect((await code()).body.error.code).toBe('CODE_WRONG');
      expect(page.cookies.has('__Secure-adm_2fa')).toBe(true);
      expect((await code()).body.error.code).toBe('CODE_TOO_MANY');
      expect(page.cookies.has('__Secure-adm_2fa')).toBe(false);
    });

    it('upload a photo as a file, and everyone sees it as one', async () => {
      const page = new Page();
      await staffSignIn(page);
      const photo = await sharp({
        create: { width: 301, height: 401, channels: 3, background: '#123' },
      })
        .webp()
        .toBuffer();
      const announced = await page.call('post', '/admin/api/media/upload-url', {
        contentType: 'image/webp',
        bytes: photo.length,
        width: 301,
        height: 401,
      });
      const { mediaId, upload } = announced.body.data;
      const put = (visitor: Page, bytes: Buffer) =>
        visitor.call('put', upload.url, bytes, {
          'content-type': 'image/webp',
        });
      expect((await put(new Page(), photo)).status).toBe(401);
      expect((await put(page, Buffer.alloc(4_000_000))).status).toBe(422);
      expect((await put(page, photo)).status).toBe(204);
      const kept = await page.call(
        'post',
        `/admin/api/media/${mediaId}/confirm`,
      );
      expect(kept.status).toBe(200);

      const shown = await new Page().call('get', `/api/media/${mediaId}`);
      expect(shown.headers['content-type']).toBe('image/webp');
      expect(shown.headers['cache-control']).toContain('immutable');
      expect(Buffer.compare(shown.body as Buffer, photo)).toBe(0);
    });

    it('download products as a spreadsheet', async () => {
      const page = new Page();
      await staffSignIn(page);
      const { headers, text } = await page.call(
        'get',
        '/admin/api/products/export?ids=prd_001,prd_002',
      );
      expect(headers['content-type']).toBe('text/csv; charset=utf-8');
      expect(headers['content-disposition']).toMatch(
        /^attachment; filename="products-\d{4}-\d\d-\d\d\.csv"$/,
      );
      const lines = text.split('\r\n');
      expect(lines).toHaveLength(3);
      expect(lines[0]).toContain('id,slug,name,status,category');
    });
  });
});
