import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '@src/app.module.js';
import { configureApp } from '@src/core/config/app.setup.js';
import { PrismaService } from '@src/core/database/prisma.service.js';
import { SMS_GATEWAY } from '@src/integrations/sms/sms.module.js';
import { SessionsService } from '@src/modules/sessions/sessions.service.js';
import type { BuiltInRole } from '@src/modules/staff/permissions.js';

export interface Answer {
  status: number;
  /** The answer's `data`; its shape is what the tests check. */
  data: any;
  meta?: any;
  error?: {
    code: string;
    fieldErrors?: Record<string, string[]>;
    meta?: any;
  };
}
type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
type Call = (
  method: Method,
  path: string,
  body?: object,
  headers?: object,
) => Promise<Answer>;

/** Poisha. */
export const PRICE = 100_000;

/**
 * The app with staff who are signed in already, for the tests of the console's calls. What they
 * make has `run` in its name or belongs to these staff and products; `close` deletes it.
 */
export async function startConsole() {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(SMS_GATEWAY)
    .useValue({ send: () => Promise.resolve() })
    // Every request here comes from one IP.
    .overrideGuard(ThrottlerGuard)
    .useValue({ canActivate: () => true })
    .compile();
  const app: INestApplication<App> = configureApp(
    moduleRef.createNestApplication(),
  );
  await app.listen(0);
  const prisma = app.get(PrismaService);
  const run = Date.now().toString(36);
  const staffIds: string[] = [];
  const productIds: string[] = [];
  const phones: string[] = [];

  const send = async (
    method: Method,
    path: string,
    body?: object,
    headers: object = {},
  ): Promise<Answer> => {
    const req = request(app.getHttpServer())
      [method](`/api${path}`)
      .set({ ...headers });
    const res = await (body ? req.send(body) : req);
    const { data, meta, error } = res.body ?? {};
    return { status: res.status, data, meta, error };
  };

  /** Someone with this role, and how they call the API. */
  const signIn = async (role: BuiltInRole) => {
    const { id } = await prisma.staff.create({
      data: {
        name: `E2E ${role} ${run}`,
        email: `${role}-${staffIds.length}-${run}@test.local`,
        role,
        passwordHash: 'none',
      },
    });
    staffIds.push(id);
    const { accessToken } = await app
      .get(SessionsService)
      .startStaff(id, 'test');
    const call: Call = (method, path, body, headers) =>
      send(method, path, body, {
        Authorization: `Bearer ${accessToken}`,
        ...headers,
      });
    return { id, call };
  };

  /** A product the shop sells, in white, M and L, with this much of each. */
  const addProduct = async (qty = 10, extra: object = {}) => {
    const id = `prd_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
    await prisma.product.create({
      data: {
        id,
        slug: `${id.replace('_', '-')}-${run}`,
        name: `Shirt ${run} ${productIds.length + 1}`,
        description: 'For tests.',
        categoryPath: 'men/shirts',
        productType: 'shirt',
        status: 'active',
        everPublished: true,
        colours: ['white'],
        sizeSet: 'men-tops',
        sizes: ['M', 'L'],
        price: PRICE,
        lowStockThreshold: 2,
        skus: {
          create: ['M', 'L'].map((size) => ({ colour: 'white', size, qty })),
        },
        photos: {
          create: {
            position: 0,
            colour: 'white',
            alt: 'Shirt',
            mediaId: 'seed_test',
            src: '/icon.svg',
            width: 1200,
            height: 1500,
          },
        },
        ...extra,
      },
    });
    await touchCatalog();
    productIds.push(id);
    return id;
  };

  /** Servers read the catalogue again. */
  const touchCatalog = () =>
    prisma.catalogState.update({
      where: { id: 1 },
      data: { revision: { increment: 1 } },
    });

  let next = Number(String(Date.now()).slice(-7));
  const newPhone = () => {
    next = (next + 1) % 10_000_000;
    const phone = `+880191${String(next).padStart(7, '0')}`;
    phones.push(phone);
    return phone;
  };

  const addressOf = (phone: string) => ({
    name: 'Test Customer',
    phone,
    email: null,
    divisionCode: 'dhaka',
    districtCode: 'dhaka',
    area: 'Dhanmondi',
    street: 'House 1, Road 2',
    note: '',
  });

  /** An order staff take by phone. */
  const order = async (
    call: Call,
    lines: { skuId: string; qty: number }[],
    { phone = newPhone(), confirmed = true, ...rest }: Record<string, any> = {},
  ) => {
    const quote = await call('post', '/admin/orders/quote', {
      lines,
      districtCode: 'dhaka',
      discount: null,
    });
    expect(quote.status).toBe(200);
    const made = await call('post', '/admin/orders', {
      source: 'phone',
      lines,
      address: addressOf(phone),
      discount: null,
      note: '',
      confirmed,
      total: quote.data.pricing.total.amount,
      ...rest,
    });
    expect(made).toMatchObject({ status: 201 });
    return made.data;
  };

  /** Moves an order along, one step after the other. */
  const move = async (call: Call, id: string, ...steps: string[]) => {
    let { data } = await call('get', `/admin/orders/${id}`);
    for (const to of steps) {
      const { version } = data;
      const body =
        to === 'shipped'
          ? {
              to,
              version,
              courier: { courier: 'pathao', trackingNumber: 'T1' },
            }
          : { to, version, ...(to === 'cancelled' && { reason: 'Test' }) };
      const moved = await call('post', `/admin/orders/${id}/status`, body);
      expect({ to, ...moved }).toMatchObject({ to, status: 200 });
      data = moved.data;
    }
    return data;
  };

  const close = async () => {
    const orders = await prisma.order.findMany({
      where: { phone: { in: phones } },
      select: { id: true },
    });
    const orderIds = orders.map(({ id }) => id);
    await prisma.payoutParcel.deleteMany({
      where: { orderId: { in: orderIds } },
    });
    await prisma.returnCase.deleteMany({
      where: { orderId: { in: orderIds } },
    });
    await prisma.mediaUsage.deleteMany({
      where: { entityType: 'order', entityId: { in: orderIds } },
    });
    await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
    await prisma.customer.deleteMany({
      where: { phones: { some: { phone: { in: phones } } } },
    });
    await prisma.payout.deleteMany({
      where: { by: { contains: run } },
    });
    await prisma.stockChange.deleteMany({
      where: { productId: { in: productIds } },
    });
    await prisma.purchase.deleteMany({
      where: { supplier: { name: { contains: run } } },
    });
    await prisma.supplier.deleteMany({ where: { name: { contains: run } } });
    await prisma.product.deleteMany({
      where: { OR: [{ id: { in: productIds } }, { name: { contains: run } }] },
    });
    await prisma.notification.deleteMany({
      where: { targetId: { in: [...orderIds, ...productIds] } },
    });
    await touchCatalog();
    await prisma.auditEntry.deleteMany({
      where: { actorId: { in: staffIds } },
    });
    await prisma.staff.deleteMany({ where: { id: { in: staffIds } } });
    await app.close();
  };

  return {
    app,
    prisma,
    run,
    send,
    signIn,
    addProduct,
    newPhone,
    addressOf,
    order,
    move,
    touchCatalog,
    close,
  };
}
export type StaffConsole = Awaited<ReturnType<typeof startConsole>>;
