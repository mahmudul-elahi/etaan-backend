import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { MfaService, PasswordHasher } from '@nestjs/authentication';
import { ThrottlerGuard } from '@nestjs/throttler';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '@src/app.module.js';
import { configureApp } from '@src/core/config/app.setup.js';
import { PrismaService } from '@src/core/database/prisma.service.js';
import type { Identifier } from '@src/core/identifier/identifier.js';
import type { BuiltInRole } from '@src/modules/staff/permissions.js';
import { MailService } from '@src/integrations/mail/mail.service.js';
import { SMS_GATEWAY } from '@src/integrations/sms/sms.module.js';
import {
  SmsDeliveryError,
  SmsSender,
} from '@src/integrations/sms/sms-sender.js';
import { env } from '@src/core/config/env.validation.js';
import { OtpSender } from '@src/modules/auth/otp/otp-sender.js';
import { hashSession } from '@src/modules/store-auth/shopper.guard.js';
import { ShopSettingsService } from '@src/modules/content/shop-settings.service.js';
import { totpCode, totpStep } from '../helpers/totp.js';

// ConfigModule reads the environment when app.module is imported, so set it before the imports run.
vi.hoisted(() => {
  // No storefront to refresh.
  process.env.STOREFRONT_URL = '';
  process.env.SHOP_EMAILS = 'shop@test.local';
});

/** Captures codes instead of sending them. */
class CapturingOtpSender extends OtpSender {
  readonly codes = new Map<string, string>();
  async send(to: Identifier, code: string) {
    this.codes.set(to.value, code);
  }
}

/** Captures order messages; numbers in `broken` can't be reached. */
class FakeGateway extends SmsSender {
  readonly sent: { to: string; text: string }[] = [];
  readonly broken = new Set<string>();
  async send(to: string, text: string) {
    if (this.broken.has(to))
      throw new SmsDeliveryError('Invalid number', 416, 'permanent');
    this.sent.push({ to, text });
  }
}

interface Answer {
  status: number;
  /** The answer's `data`; its shape is what the tests check. */
  data: any;
  meta?: any;
  error?: { code: string; fieldErrors?: Record<string, string[]> };
}
type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

const PASSWORD = 'e2e-password-1234';
/** Poisha. Enough of it is free of the delivery fee, and too much is over the COD limit. */
const PRICE = 60_000;

/** A guest's device, or a customer on one. */
class Device {
  readonly session = randomUUID().replaceAll('-', '');
  token?: string;
  constructor(
    private readonly send: (
      method: Method,
      path: string,
      options: { body?: object; token?: string; headers?: object },
    ) => Promise<Answer>,
  ) {}

  call(method: Method, path: string, body?: object, headers: object = {}) {
    return this.send(method, path, {
      body,
      token: this.token,
      headers: { 'x-cart-session': this.session, ...headers },
    });
  }

  add(skuId: string, qty = 1) {
    return this.call('post', '/cart/items', { skuId, qty });
  }

  /** The bag's checkout, up to the last screen. */
  async toReview(phone: string, district = DHAKA) {
    const next = async (method: Method, path: string, body?: object) => {
      const { status, data, error } = await this.call(method, path, body);
      expect({ path, status, error }).toEqual({ path, status: 200 });
      return data;
    };
    const { id } = await next('post', '/checkout/sessions');
    const path = `/checkout/${id}`;
    await next('put', `${path}/address`, addressOf(phone, district));
    const { step } = await next('put', `${path}/payment-method`, {
      method: 'cod',
    });
    expect(step).toBe('review');
    return id as string;
  }

  place(checkoutId: string, key: string = randomUUID()) {
    return this.call('post', `/checkout/${checkoutId}/place-order`, undefined, {
      'idempotency-key': key,
    });
  }
}

const DHAKA = { divisionCode: 'dhaka', districtCode: 'dhaka' };
const SYLHET = { divisionCode: 'sylhet', districtCode: 'sylhet' };
const addressOf = (phone: string, district = DHAKA) => ({
  name: 'Test Customer',
  phone,
  email: null,
  ...district,
  area: 'Dhanmondi',
  street: 'House 1, Road 2',
  note: '',
});

describe('Bag, checkout and orders (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const otp = new CapturingOtpSender();
  const gateway = new FakeGateway();
  const mail = { send: vi.fn(async () => undefined) };
  // Not the time: specs start in the same millisecond, and each deletes what has its name.
  const run = randomUUID().slice(0, 8);
  const staff = new Map<BuiltInRole, string>();
  const staffIds: string[] = [];
  const phones: string[] = [];
  const start = Number(String(Date.now()).slice(-7));

  /** A number no other test uses: orders are limited per number. */
  const newPhone = () => {
    const phone = `+88013${String((start + phones.length) % 1e8).padStart(8, '0')}`;
    phones.push(phone);
    return phone;
  };

  const call = async (
    method: Method,
    path: string,
    {
      body,
      token,
      headers = {},
    }: { body?: object; token?: string; headers?: object } = {},
  ): Promise<Answer> => {
    let req = request(app.getHttpServer())
      [method](`/api${path}`)
      .set({ ...headers });
    if (token) req = req.set('Authorization', `Bearer ${token}`);
    const res = await (body ? req.send(body) : req);
    const { data, meta, error } = res.body;
    return { status: res.status, data, meta, error };
  };
  const as = (role: BuiltInRole, method: Method, path: string, body?: object) =>
    call(method, `/admin${path}`, { body, token: staff.get(role) });

  let products = 0;
  /** A product of its own, with this many of its only colour and size. */
  const newSku = async (qty: number, price = PRICE) => {
    const id = `prd_e2e_${run}_${++products}`;
    await prisma.product.create({
      data: {
        id,
        slug: `e2e-${run}-${products}`,
        name: `E2E product ${products}`,
        description: 'For the tests.',
        details: [],
        care: [],
        categoryPath: 'men/shirts',
        productType: 'shirt',
        status: 'active',
        colours: ['black'],
        sizeSet: 'men-tops',
        sizes: ['M'],
        price,
        everPublished: true,
        publishedAt: new Date(),
        skus: { create: { colour: 'black', size: 'M', qty } },
        photos: {
          create: {
            position: 0,
            colour: 'black',
            alt: 'E2E',
            mediaId: 'seed_shirt_black_front',
            src: '/mock/products/shirt-black-front.webp',
            width: 1200,
            height: 1500,
          },
        },
      },
    });
    await touchCatalog();
    return { productId: id, skuId: `${id}-black-M` };
  };
  const touchCatalog = () =>
    prisma.catalogState.update({
      where: { id: 1 },
      data: { revision: { increment: 1 } },
    });
  const setStock = async (productId: string, qty: number) => {
    await prisma.productSku.updateMany({ where: { productId }, data: { qty } });
    await touchCatalog();
  };
  const left = async (productId: string) =>
    (await prisma.productSku.findFirstOrThrow({ where: { productId } })).qty;

  const devices: Device[] = [];
  const newDevice = () => {
    const device = new Device(call);
    devices.push(device);
    return device;
  };

  /** A guest order with one piece, or the given line. */
  const order = async (
    options: { skuId?: string; qty?: number; district?: typeof DHAKA } = {},
  ) => {
    const device = newDevice();
    const phone = newPhone();
    const skuId = options.skuId ?? (await newSku(20)).skuId;
    await device.add(skuId, options.qty);
    const checkoutId = await device.toReview(phone, options.district);
    const placed = await device.place(checkoutId);
    expect(placed.status).toBe(200);
    return { id: placed.data.orderId as string, device, phone, checkoutId };
  };

  const signIn = async (device: Device, phone: string) => {
    const contact = { channel: 'sms', phone };
    // Signing in twice within the minute between two codes. Only that: a code for a checkout must
    // not stand in the way of a sign-in right after it.
    await prisma.otpCode.deleteMany({
      where: { identifier: phone, purpose: 'login' },
    });
    await device.call('post', '/auth/otp/send', {
      ...contact,
      purpose: 'login',
    });
    const { data } = await device.call('post', '/auth/otp/verify', {
      ...contact,
      code: otp.codes.get(phone),
      remember: false,
    });
    device.token = data.tokens.accessToken;
    return data.user;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OtpSender)
      .useValue(otp)
      .overrideProvider(SMS_GATEWAY)
      .useValue(gateway)
      .overrideProvider(MailService)
      .useValue(mail)
      // Every request here comes from one IP.
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = configureApp(moduleRef.createNestApplication());
    await app.listen(0);
    prisma = app.get(PrismaService);
    const mfa = app.get(MfaService);
    for (const role of [
      'owner',
      'admin',
      'orderManager',
      'support',
      'contentEditor',
    ] as const) {
      const email = `shop-${role}-${run}@test.local`.toLowerCase();
      const { id } = await prisma.staff.create({
        data: {
          name: `E2E ${role}`,
          email,
          role,
          passwordHash: await new PasswordHasher().hash(PASSWORD),
        },
      });
      staffIds.push(id);
      const { secret } = await mfa.enroll(id, email);
      // The previous step's code (one either side is accepted): the current one is for signing in.
      const previous = totpCode(secret, totpStep(Date.now()) - 1);
      expect(await mfa.confirm(id, previous)).toBe(true);
      const { data } = await call('post', '/admin/auth/login', {
        body: { email, password: PASSWORD },
      });
      const signedIn = await call('post', '/admin/auth/verify-2fa', {
        body: {
          challengeId: data.challengeId,
          code: totpCode(secret, totpStep(Date.now())),
        },
      });
      staff.set(role, signedIn.data.tokens.accessToken);
    }
  });

  afterAll(async () => {
    const own = { startsWith: `prd_e2e_${run}_` };
    await prisma.order.deleteMany({ where: { phone: { in: phones } } });
    await prisma.checkout.deleteMany({
      where: { lines: { some: { productId: own } } },
    });
    await prisma.cart.deleteMany({
      where: {
        sessionHash: { in: devices.map(({ session }) => hashSession(session)) },
      },
    });
    await prisma.product.deleteMany({ where: { id: own } });
    await touchCatalog();
    await prisma.pageSeo.deleteMany({ where: { title: { contains: run } } });
    await prisma.auditEntry.deleteMany({
      where: { actorId: { in: staffIds } },
    });
    const mine = { userId: { in: staffIds } };
    await prisma.mfaAuthenticator.deleteMany({ where: mine });
    await prisma.mfaFailure.deleteMany({ where: mine });
    await prisma.staff.deleteMany({ where: { id: { in: staffIds } } });
    await prisma.user.deleteMany({ where: { phone: { in: phones } } });
    await prisma.otpCode.deleteMany({ where: { identifier: { in: phones } } });
    await app.close();
  });

  describe('the bag', () => {
    it('keeps what a guest adds, at most what is left', async () => {
      const { skuId, productId } = await newSku(3);
      const device = newDevice();
      expect((await call('get', '/cart')).status).toBe(422);
      expect(await device.add(skuId, 2)).toMatchObject({
        status: 200,
        data: {
          lines: [{ lineId: skuId, qty: 2, maxQty: 3, status: 'ok' }],
          pricing: { subtotal: { amount: 2 * PRICE, currency: 'BDT' } },
        },
      });
      expect((await device.add(skuId, 2)).error?.code).toBe('QTY_LIMIT');

      // Someone else bought two of them.
      await setStock(productId, 1);
      expect((await device.call('get', '/cart')).data).toMatchObject({
        lines: [{ qty: 1, lineTotal: { amount: PRICE } }],
        warnings: [{ code: 'QTY_REDUCED', requested: 2, applied: 1 }],
      });
      expect((await device.call('get', '/cart/count')).data).toEqual({
        count: 1,
      });
      // Another device has its own.
      expect((await newDevice().call('get', '/cart')).data.lines).toEqual([]);
      const empty = await device.call('delete', `/cart/items/${skuId}`);
      expect(empty.data.lines).toEqual([]);
    });

    it("joins the customer's bag after a sign-in", async () => {
      const [a, b] = [await newSku(9), await newSku(9)];
      const phone = newPhone();
      const first = newDevice();
      await signIn(first, phone);
      await first.add(a.skuId, 2);

      const second = newDevice();
      await second.add(a.skuId, 1);
      await second.add(b.skuId, 1);
      await signIn(second, phone);
      const merged = await second.call('post', '/cart/merge');
      const quantities = Object.fromEntries(
        merged.data.lines.map((line: any) => [line.lineId, line.qty]),
      );
      expect(quantities).toEqual({ [a.skuId]: 3, [b.skuId]: 1 });
      // Merging again adds nothing, and the first device sees the same bag.
      await second.call('post', '/cart/merge');
      expect((await first.call('get', '/cart/count')).data).toEqual({
        count: 4,
      });
    });

    it('tells about a new price', async () => {
      const { skuId, productId } = await newSku(5);
      const device = newDevice();
      await device.add(skuId);
      await prisma.product.update({
        where: { id: productId },
        data: { price: PRICE + 5_000 },
      });
      await touchCatalog();
      expect((await device.call('get', '/cart')).data.lines[0]).toMatchObject({
        unitPrice: { amount: PRICE + 5_000 },
        priceChanged: { from: { amount: PRICE } },
      });
    });
  });

  describe('checkout', () => {
    it('makes one order, however often it is asked for', async () => {
      const { skuId, productId } = await newSku(5);
      const device = newDevice();
      const phone = newPhone();
      await device.add(skuId, 2);
      const id = await device.toReview(phone);
      const answers = await Promise.all([
        device.place(id, 'key-1'.padEnd(20, '0')),
        device.place(id, 'key-2'.padEnd(20, '0')),
        device.place(id, 'key-1'.padEnd(20, '0')),
      ]);
      const ids = new Set(answers.map(({ data }) => data.orderId));
      expect(answers.map(({ status }) => status)).toEqual([200, 200, 200]);
      expect(ids.size).toBe(1);
      expect(await left(productId)).toBe(3);
      expect(await prisma.order.count({ where: { phone } })).toBe(1);
      expect((await device.call('get', '/cart')).data.lines).toEqual([]);

      const [orderId] = ids;
      expect(await device.call('get', `/orders/${orderId}`)).toMatchObject({
        status: 200,
        data: {
          status: { delivery: 'placed', money: 'due' },
          lines: [{ qty: 2, unitPrice: { amount: PRICE } }],
        },
      });
      await vi.waitFor(() =>
        expect(mail.send).toHaveBeenCalledWith(
          'shop@test.local',
          expect.objectContaining({
            subject: expect.stringContaining('New order'),
          }),
          expect.anything(),
        ),
      );
    });

    it('sells the last piece once', async () => {
      const { skuId, productId } = await newSku(1);
      const buyers = Array.from({ length: 4 }, newDevice);
      for (const device of buyers) await device.add(skuId);
      const starts = await Promise.all(
        buyers.map((device) => device.call('post', '/checkout/sessions')),
      );
      const winners = starts.filter(({ status }) => status === 200);
      expect(winners).toHaveLength(1);
      for (const { status, error } of starts)
        if (status !== 200) expect(error?.code).toBe('OUT_OF_STOCK');

      const winner = buyers[starts.findIndex(({ status }) => status === 200)]!;
      const id = await winner.toReview(newPhone());
      expect((await winner.place(id)).status).toBe(200);
      expect(await left(productId)).toBe(0);
      const late = await buyers
        .find((device) => device !== winner)!
        .call('post', '/checkout/sessions');
      expect(late.error?.code).toBe('OUT_OF_STOCK');
    });

    it('gives a hold that ran out to whoever comes first', async () => {
      const { skuId } = await newSku(1);
      const [slow, quick] = [newDevice(), newDevice()];
      await slow.add(skuId);
      await quick.add(skuId);
      const slowId = await slow.toReview(newPhone());
      await prisma.checkout.update({
        where: { id: slowId },
        data: { heldUntil: new Date(Date.now() - 1_000) },
      });
      const quickId = await quick.toReview(newPhone());
      expect((await slow.place(slowId)).error?.code).toBe(
        'RESERVATION_EXPIRED',
      );
      expect((await quick.place(quickId)).status).toBe(200);
    });

    it('asks again when a price changed', async () => {
      const { skuId, productId } = await newSku(5);
      const device = newDevice();
      const phone = newPhone();
      await device.add(skuId);
      const id = await device.toReview(phone);
      await prisma.product.update({
        where: { id: productId },
        data: { price: PRICE + 1_000 },
      });
      await touchCatalog();
      expect((await device.place(id)).error?.code).toBe('PRICE_CHANGED');
      const { data } = await device.call('get', `/checkout/${id}`);
      expect(data.lines[0].unitPrice.amount).toBe(PRICE + 1_000);
      expect((await device.place(id)).status).toBe(200);
      const saved = await prisma.order.findFirstOrThrow({ where: { phone } });
      expect(saved.subtotal).toBe(PRICE + 1_000);
    });

    it('works out the fee, and refuses cash over the limit', async () => {
      const settings = app.get(ShopSettingsService);
      const delivery = await settings.get('delivery');
      const { codMaxAmount } = await settings.get('checkout');
      const fee = (zone: string) =>
        delivery.zones.find(({ id }) => id === zone)!.fee;
      const free = Math.ceil(delivery.freeShippingThreshold / 100) * 100;

      const start = async (price: number) => {
        const device = newDevice();
        await device.add((await newSku(5, price)).skuId);
        const { data } = await device.call('post', '/checkout/sessions');
        expect(data.pricing.delivery).toBeNull();
        const address = (district: typeof DHAKA, phone = newPhone()) =>
          device.call(
            'put',
            `/checkout/${data.id}/address`,
            addressOf(phone, district),
          );
        return { device, id: data.id as string, address };
      };

      const cheap = await start(PRICE);
      expect((await cheap.address(DHAKA)).data.pricing.delivery.amount).toBe(
        fee('inside_dhaka'),
      );
      expect((await cheap.address(SYLHET)).data.pricing).toMatchObject({
        delivery: { amount: fee('outside_dhaka') },
        total: { amount: PRICE + fee('outside_dhaka') },
      });
      const enough = await start(free);
      expect((await enough.address(SYLHET)).data.pricing.delivery.amount).toBe(
        0,
      );

      const dear = await start(codMaxAmount + 100);
      const shown = await dear.address(DHAKA);
      expect(shown.data.paymentMethods).toEqual([
        { id: 'cod', available: false },
      ]);
      const refused = await dear.device.call(
        'put',
        `/checkout/${dear.id}/payment-method`,
        { method: 'cod' },
      );
      expect(refused.error?.code).toBe('COD_LIMIT');
    });

    it('needs the screens in order, and no code for the phone', async () => {
      const device = newDevice();
      const nothing = await device.call('post', '/checkout/sessions');
      expect(nothing.error?.code).toBe('CART_EMPTY');
      await device.add((await newSku(5)).skuId);
      const { data } = await device.call('post', '/checkout/sessions');
      const path = `/checkout/${data.id}`;
      const pay = () =>
        device.call('put', `${path}/payment-method`, { method: 'cod' });
      expect((await pay()).error?.code).toBe('CHECKOUT_INCOMPLETE');
      expect((await device.place(data.id)).error?.code).toBe(
        'CHECKOUT_INCOMPLETE',
      );
      const wrong = await device.call('put', `${path}/address`, {
        ...addressOf(newPhone()),
        districtCode: 'sylhet',
      });
      expect(wrong).toMatchObject({
        status: 422,
        error: { fieldErrors: { districtCode: expect.anything() } },
      });
      await device.call('put', `${path}/address`, addressOf(newPhone()));
      const paid = await pay();
      expect(paid.data).toMatchObject({ step: 'review', customer: null });
      expect((await device.place(data.id)).status).toBe(200);
    });

    it('needs a confirmed phone with COD_PHONE_CODE', async () => {
      onTestFinished(() => void (env().COD_PHONE_CODE = false));
      env().COD_PHONE_CODE = true;
      const device = newDevice();
      const phone = newPhone();
      await device.add((await newSku(5)).skuId);
      const { data } = await device.call('post', '/checkout/sessions');
      const path = `/checkout/${data.id}`;
      await device.call('put', `${path}/address`, addressOf(phone));
      const pay = () =>
        device.call('put', `${path}/payment-method`, { method: 'cod' });
      expect((await pay()).error?.code).toBe('COD_OTP_REQUIRED');
      await device.call('post', `${path}/phone-code`);
      await device.call('post', `${path}/phone-code/verify`, {
        code: otp.codes.get(phone),
      });
      expect((await pay()).data.step).toBe('review');
    });

    it("doesn't ask a customer for a code to their own number", async () => {
      onTestFinished(() => void (env().COD_PHONE_CODE = false));
      env().COD_PHONE_CODE = true;
      const device = newDevice();
      const phone = newPhone();
      await signIn(device, phone);
      await device.add((await newSku(5)).skuId);
      const { data } = await device.call('post', '/checkout/sessions');
      const path = `/checkout/${data.id}`;
      await device.call('put', `${path}/address`, addressOf(phone));
      const paid = await device.call('put', `${path}/payment-method`, {
        method: 'cod',
      });
      expect(paid.data.step).toBe('review');
      // Another number is a number nobody confirmed.
      const other = await device.call(
        'put',
        `${path}/address`,
        addressOf(newPhone()),
      );
      expect(other.data.step).toBe('payment');
      expect((await device.place(data.id)).error?.code).toBe(
        'COD_OTP_REQUIRED',
      );
    });

    it('stops one number from ordering again and again', async () => {
      const { codOrdersPerPhonePerDay: limit } = await app
        .get(ShopSettingsService)
        .get('checkout');
      const { skuId, productId } = await newSku(20);
      const phone = newPhone();
      const codes = [];
      for (let i = 0; i <= limit; i++) {
        const device = newDevice();
        await device.add(skuId);
        const { data } = await device.call('post', '/checkout/sessions');
        const path = `/checkout/${data.id}`;
        await device.call('put', `${path}/address`, addressOf(phone));
        await device.call('put', `${path}/payment-method`, { method: 'cod' });
        const { status, error } = await device.place(data.id);
        codes.push(error?.code ?? status);
      }
      expect(codes).toEqual([...Array(limit).fill(200), 'ORDER_LIMIT']);
      expect(await left(productId)).toBe(20 - limit);
    });

    it("hides other people's checkouts and orders", async () => {
      const { id, checkoutId } = await order();
      const stranger = newDevice();
      const paths = [`/checkout/${checkoutId}`, `/orders/${id}`];
      for (const path of paths)
        expect((await stranger.call('get', path)).status).toBe(404);
      await signIn(stranger, newPhone());
      for (const path of paths)
        expect((await stranger.call('get', path)).status).toBe(404);
      expect((await stranger.place(checkoutId)).status).toBe(404);
    });
  });

  describe('a placed order', () => {
    it('joins the account of whoever proves the phone number', async () => {
      const { id, device, phone } = await order();
      const other = await order();
      // The other order's id doesn't help on this device.
      await signIn(device, phone);
      const claimed = await device.call('post', '/orders/claim', {
        orderId: other.id,
      });
      expect(claimed.data).toEqual({ linked: [id] });
      const mine = await device.call('get', '/orders');
      expect(mine.data.map((row: any) => row.id)).toEqual([id]);
      expect(mine.meta.pagination).toEqual({
        page: 1,
        pageSize: 10,
        total: 1,
        totalPages: 1,
      });
    });

    it('is tracked by number and phone, with five tries', async () => {
      const { id, phone } = await order();
      const { number } = await prisma.order.findUniqueOrThrow({
        where: { id },
      });
      const track = (value: string) =>
        call('post', '/orders/track', {
          body: { orderNumber: number.toLowerCase(), phone: value },
        });
      const found = await track(phone);
      expect(found).toMatchObject({
        status: 200,
        data: { status: { delivery: 'placed' } },
      });
      // Nothing about who ordered or where it goes.
      expect(JSON.stringify(found.data)).not.toMatch(/Test Customer|Road 2/);
      const tries = [];
      for (let i = 0; i < 6; i++) tries.push((await track(newPhone())).status);
      expect(tries).toEqual([404, 404, 404, 404, 404, 429]);
      expect((await track(phone)).status).toBe(429);
    });
  });

  describe('staff', () => {
    const move = (role: BuiltInRole, id: string, body: object) =>
      as(role, 'post', `/orders/${id}/status`, body);
    const parcel = (trackingNumber: string) => ({
      courier: { courier: 'pathao', trackingNumber, url: null },
    });

    it('take an order to the door, and the customer hears about it', async () => {
      const { id, phone } = await order({ qty: 2 });
      const list = await as('support', 'get', `/orders?q=0${phone.slice(4)}`);
      expect(list.data).toMatchObject({ total: 1, items: [{ id }] });

      let version = 1;
      for (const step of [
        { to: 'confirmed' },
        { to: 'packed' },
        { to: 'shipped', ...parcel('PT-1') },
        { to: 'delivered' },
      ]) {
        const { status, data } = await move('orderManager', id, {
          ...step,
          version,
        });
        expect(status).toBe(200);
        expect(data).toMatchObject({
          status: { delivery: step.to },
          version: ++version,
        });
      }
      const done = await as('support', 'get', `/orders/${id}`);
      expect(done.data.status.money).toBe('collected');
      await vi.waitFor(() => {
        const texts = gateway.sent
          .filter(({ to }) => to === phone)
          .map(({ text }) => text);
        expect(texts).toHaveLength(2);
        expect(texts.some((text) => text.includes('PT-1'))).toBe(true);
      });

      expect(
        (await as('orderManager', 'post', '/orders/settle', { ids: [id] }))
          .status,
      ).toBe(403);
      const settled = await as('admin', 'post', '/orders/settle', {
        ids: [id, 'ord_none'],
      });
      expect(settled.data).toEqual({ updated: [id] });
    });

    it('get a cancelled order back in stock, once', async () => {
      const { skuId, productId } = await newSku(5);
      const { id } = await order({ skuId, qty: 2 });
      expect(await left(productId)).toBe(3);
      const cancel = { to: 'cancelled', version: 1, reason: 'Asked for it' };
      const answers = await Promise.all([
        move('admin', id, cancel),
        move('admin', id, cancel),
      ]);
      expect(new Set(answers.map(({ status }) => status))).toEqual(
        new Set([200, 409]),
      );
      expect(await left(productId)).toBe(5);
      expect(answers.find(({ status }) => status === 200)!.data).toMatchObject({
        status: { delivery: 'cancelled', money: 'nothing_due' },
        cancelReason: 'Asked for it',
      });
    });

    it('cannot skip a step, and the try is in the log', async () => {
      const { id } = await order();
      const skip = await move('owner', id, { to: 'delivered', version: 1 });
      expect(skip.error?.code).toBe('INVALID_TRANSITION');
      const { data } = await as(
        'owner',
        'get',
        `/audit?entity=order&entityId=${id}`,
      );
      expect(data.items[0]).toMatchObject({
        action: 'refusedStatus',
        changes: [{ field: 'status', before: 'placed', after: 'delivered' }],
      });
    });

    it('only do what their role allows', async () => {
      const { id } = await order();
      expect((await as('contentEditor', 'get', '/orders')).status).toBe(403);
      const confirm = { to: 'confirmed', version: 1 };
      expect((await move('support', id, confirm)).status).toBe(403);
      expect((await move('orderManager', id, confirm)).status).toBe(200);
      // Once it is confirmed, calling it off takes an admin.
      const cancel = { to: 'cancelled', version: 2, reason: 'No answer' };
      expect((await move('orderManager', id, cancel)).status).toBe(403);
      const stale = await move('admin', id, { ...cancel, version: 1 });
      expect(stale.error?.code).toBe('VERSION_CONFLICT');
      expect((await move('admin', id, cancel)).status).toBe(200);
    });

    it('write notes and correct the address, not the total', async () => {
      const { id, phone } = await order();
      const note = await as('support', 'post', `/orders/${id}/notes`, {
        text: 'Call after five',
      });
      expect(note.data).toMatchObject({
        version: 1,
        notes: [{ author: 'E2E support', text: 'Call after five' }],
      });
      const contact = (district: typeof DHAKA) =>
        as('orderManager', 'patch', `/orders/${id}/contact`, {
          version: 1,
          address: { ...addressOf(phone, district), area: 'Uttara' },
        });
      expect((await contact(SYLHET)).error?.code).toBe('FEE_WOULD_CHANGE');
      expect((await contact(DHAKA)).data).toMatchObject({
        version: 2,
        address: { area: 'Uttara' },
      });
      const entry = await prisma.auditEntry.findFirstOrThrow({
        where: { entityId: id, action: 'updated' },
      });
      expect(JSON.stringify(entry)).not.toContain('Uttara');
    });

    it("don't lose a step to an SMS that fails", async () => {
      const { id, phone } = await order();
      gateway.broken.add(phone);
      const moved = await move('owner', id, { to: 'confirmed', version: 1 });
      expect(moved.data.status.delivery).toBe('confirmed');
      await vi.waitFor(async () =>
        expect(
          await prisma.orderMessage.findFirst({
            where: { orderId: id, channel: 'sms' },
          }),
        ).toMatchObject({ status: 'failed', error: 'Invalid number' }),
      );
    });

    it('see the money and the stock of the shop on the dashboard', async () => {
      const before = (await as('owner', 'get', '/overview?range=7d')).data;
      const { skuId } = await newSku(3);
      const { id } = await order({ skuId });
      const after = (await as('owner', 'get', '/overview?range=7d')).data;
      expect(after.revenue).toHaveLength(7);
      expect(after.recentOrders[0].id).toBe(id);
      expect(after.revenue.at(-1).value).toBeGreaterThan(
        before.revenue.at(-1).value,
      );
      const placed = ({ ordersByStatus }: any) =>
        ordersByStatus.find(({ status }: any) => status === 'placed').count;
      expect(placed(after)).toBe(placed(before) + 1);
    });

    it('write the titles search engines show', async () => {
      const list = await as('contentEditor', 'get', '/seo/pages');
      // One nobody wrote anything for, so nothing of the dev shop is lost.
      const page = list.data.items.find((item: any) => !item.updatedAt);
      const path = `/seo/pages/${page.type}/${page.id}`;
      const body = {
        version: page.version,
        title: `E2E ${run}`,
        description: '',
      };
      expect((await as('orderManager', 'put', path, body)).status).toBe(403);
      const saved = await as('contentEditor', 'put', path, body);
      expect(saved.data).toMatchObject({ version: page.version + 1 });
      const again = await as('contentEditor', 'put', path, body);
      expect(again.error?.code).toBe('VERSION_CONFLICT');
      const { data } = await call('get', '/content/page-seo');
      expect(data.pages[page.id]).toEqual({
        title: body.title,
        description: '',
      });
    });
  });
});
