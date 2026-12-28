import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import {
  PRICE,
  startConsole,
  type StaffConsole,
} from '../helpers/staff-console.js';

// ConfigModule reads the environment when app.module is imported.
vi.hoisted(() => {
  process.env.STOREFRONT_URL = '';
});

type Call = Awaited<ReturnType<StaffConsole['signIn']>>['call'];

const HOUR = 3_600_000;
const at = (ms: number) => new Date(Date.now() + ms).toISOString();

/** Codes for some products or categories, pictures of promotions, and the shop's own logo. */
describe('Coupons for part of the shop, pictures and logo (e2e)', () => {
  let shop: StaffConsole;
  let admin: Call;
  /** The dearer one, PRICE. */
  let shirt: string;
  /** Half of PRICE, in another category. */
  let jeans: string;
  const mediaIds: string[] = [];
  const category = () => `men/own-${shop.run}`;

  beforeAll(async () => {
    shop = await startConsole();
    admin = (await shop.signIn('admin')).call;
    shirt = await shop.addProduct(50);
    jeans = await shop.addProduct(50, {
      categoryPath: 'men/jeans',
      price: PRICE / 2,
    });
  });
  afterAll(async () => {
    const { prisma, run } = shop;
    const codes = { code: { contains: run.toUpperCase() } };
    const usedBy = await prisma.discount.findMany({ where: codes });
    await prisma.mediaUsage.deleteMany({
      where: { entityId: { in: usedBy.map(({ id }) => id) } },
    });
    await prisma.flashSale.deleteMany({ where: { title: { contains: run } } });
    await prisma.mediaFile.deleteMany({
      where: { name: { in: mediaIds.map((id) => `${id}.webp`) } },
    });
    await prisma.mediaFile.deleteMany({
      where: { name: { in: mediaIds.map((id) => `${id}.png`) } },
    });
    await shop.close();
    await prisma.discount.deleteMany({ where: codes });
    await prisma.category.deleteMany({ where: { path: { contains: run } } });
    await prisma.customRole.deleteMany({ where: { name: { contains: run } } });
  });

  let made = 0;
  const body = (extra: object = {}) => ({
    code: `C${(made += 1)}X${shop.run}`.toUpperCase(),
    kind: 'amount',
    value: 30_000,
    maxDiscount: null,
    minSpend: null,
    startsAt: at(-HOUR),
    endsAt: null,
    usageLimit: null,
    perPhoneLimit: null,
    excludeSaleItems: false,
    active: true,
    ...extra,
  });
  const add = async (extra: object = {}) => {
    const answer = await admin('post', '/admin/discounts', body(extra));
    expect(answer).toMatchObject({ status: 201 });
    return answer.data;
  };
  const scope = (type: string, ...ids: string[]) => ({ scope: { type, ids } });
  /** What staff send back when they save it. */
  const fields = ({
    id: _id,
    status: _status,
    used: _used,
    givenAway: _given,
    ...rest
  }: any) => rest;

  const upload = async (
    call: Call,
    type: 'png' | 'webp',
    [width, height]: [number, number] = [80, 40],
  ) => {
    const bytes = await sharp({
      create: { width, height, channels: 4, background: '#123456' },
    })
      .toFormat(type)
      .toBuffer();
    const contentType = `image/${type}`;
    const announced = await call('post', '/admin/media/upload-url', {
      contentType,
      bytes: bytes.length,
      width,
      height,
    });
    if (announced.status !== 200) return announced;
    const { mediaId } = announced.data;
    mediaIds.push(mediaId);
    await call('put', `/admin/media/${mediaId}/upload`, {
      contentType,
      data: bytes.toString('base64'),
    });
    const { status, data } = await call(
      'post',
      `/admin/media/${mediaId}/confirm`,
    );
    expect(status).toBe(200);
    return {
      status,
      data: { src: data.url, alt: 'A picture', width, height },
      mediaId,
    };
  };

  const device = () => {
    const headers = { 'x-cart-session': randomUUID() };
    return (
      method: 'get' | 'post' | 'put' | 'patch' | 'delete',
      path: string,
      data?: object,
      extra: object = {},
    ) => shop.send(method, path, data, { ...headers, ...extra });
  };
  const inBag = async (...ids: string[]) => {
    const call = device();
    for (const id of ids)
      await call('post', '/cart/items', { skuId: `${id}-white-M`, qty: 1 });
    return call;
  };
  /** The order of a bag with both products and this code. */
  const order = async (code: string) => {
    const call = await inBag(shirt, jeans);
    expect(await call('put', '/cart/discount', { code })).toMatchObject({
      status: 200,
    });
    const { data } = await call('post', '/checkout/sessions');
    const path = `/checkout/${data.id}`;
    await call('put', `${path}/address`, shop.addressOf(shop.newPhone()));
    await call('put', `${path}/payment-method`, { method: 'cod' });
    const placed = await call('post', `${path}/place-order`, undefined, {
      'idempotency-key': randomUUID(),
    });
    expect(placed).toMatchObject({ status: 200 });
    return placed.data.orderId as string;
  };

  describe('scope', () => {
    it('is for the whole shop unless staff say otherwise', async () => {
      const code = await add();
      expect(code.scope).toEqual({ type: 'all', ids: [] });
      expect(code.banner).toBeNull();
      const some = await add(scope('products', shirt));
      expect(some.scope).toEqual({
        type: 'products',
        ids: [shirt],
        products: [{ productId: shirt, name: expect.any(String) }],
      });
      const { data } = await admin('get', `/admin/discounts?q=${some.code}`);
      expect(data.items[0].scope).toEqual(some.scope);
    });

    it('refuses what makes no sense', async () => {
      for (const extra of [
        scope('all', shirt),
        scope('products'),
        scope('products', 'prd_nothing'),
        scope('products', shirt, shirt),
        scope('categories', 'men/nothing'),
        // What is in it changes by itself.
        scope('categories', 'men/new'),
        { kind: 'free_delivery', value: 0, ...scope('products', shirt) },
      ]) {
        const { status, error } = await admin(
          'post',
          '/admin/discounts',
          body(extra),
        );
        expect({ extra, status, code: error?.code }).toEqual({
          extra,
          status: 422,
          code: 'VALIDATION_FAILED',
        });
      }
    });

    it('works in the bag while something in it matches', async () => {
      const { code } = await add(scope('products', shirt));
      const call = await inBag(jeans);
      expect(await call('put', '/cart/discount', { code })).toMatchObject({
        status: 422,
        error: { code: 'CODE_NO_MATCH' },
      });
      const line = `/cart/items/${shirt}-white-M`;
      await call('post', '/cart/items', { skuId: `${shirt}-white-M`, qty: 1 });
      const { data } = await call('put', '/cart/discount', { code });
      expect(data.pricing).toMatchObject({
        discount: { code, amount: { amount: 30_000 } },
        total: { amount: 1.5 * PRICE - 30_000 },
      });
      const without = await call('delete', line);
      expect(without).toMatchObject({
        status: 200,
        data: { pricing: { discount: null } },
      });
      const again = await call('post', '/cart/items', {
        skuId: `${shirt}-white-M`,
        qty: 1,
      });
      expect(again.data.pricing.discount).toMatchObject({ code });
    });

    it('counts only matching items towards the minimum', async () => {
      const { code } = await add({
        minSpend: PRICE,
        ...scope('products', jeans),
      });
      const call = await inBag(shirt, jeans);
      expect(await call('put', '/cart/discount', { code })).toMatchObject({
        status: 422,
        error: {
          code: 'CODE_MIN_SPEND',
          meta: { minSpend: { amount: PRICE } },
        },
      });
    });

    it('goes back to the item it was for, in refunds and reports', async () => {
      const code = await add(scope('products', shirt));
      const id = await order(code.code);
      // Staff make something else of the code: this order stays as it was.
      await admin('patch', `/admin/discounts/${code.id}`, {
        ...fields(code),
        ...scope('products', jeans),
      });
      const { lines } = await shop.move(
        admin,
        id,
        'confirmed',
        'packed',
        'shipped',
        'delivered',
      );
      const refundable = async (index: number) => {
        const { data } = await admin('post', '/admin/returns', {
          orderId: id,
          kind: 'return',
          note: '',
          lines: [{ lineId: lines[index].id, qty: 1, reason: 'size' }],
        });
        return data.refundable.amount as number;
      };
      expect(await refundable(0)).toBe(PRICE - 30_000);
      expect(await refundable(1)).toBe(PRICE / 2);

      // On a day of its own, long before the shop opened.
      await shop.prisma.order.update({
        where: { id },
        data: { placedAt: new Date('2019-03-05T06:00:00Z') },
      });
      const { data: report } = await admin(
        'get',
        '/admin/reports/sales-by-product?from=2019-03-05&to=2019-03-05',
      );
      const sales = (key: string) =>
        report.rows.find((row: any) => row.key === key).sales;
      expect(sales(shirt)).toBe(PRICE - 30_000);
      expect(sales(jeans)).toBe(PRICE / 2);
    });

    it('stays with the items of an order that staff change', async () => {
      const code = await add({
        kind: 'percent',
        value: 10,
        ...scope('products', shirt),
      });
      const id = await order(code.code);
      const { data: before } = await admin('get', `/admin/orders/${id}`);
      const change = async (version: number, wanted: [string, number][]) => {
        const change = {
          lines: wanted.map(([product, qty]) => ({
            skuId: `${product}-white-M`,
            qty,
          })),
          discount: null,
        };
        const { data: quote } = await admin('post', '/admin/orders/quote', {
          ...change,
          orderId: id,
          districtCode: 'dhaka',
        });
        const saved = await admin('put', `/admin/orders/${id}/lines`, {
          ...change,
          total: quote.pricing.total.amount,
          version,
        });
        expect(saved).toMatchObject({ status: 200 });
        return saved.data;
      };
      const more = await change(before.version, [
        [shirt, 2],
        [jeans, 2],
      ]);
      expect(more.pricing.discount.amount.amount).toBe(PRICE * 0.2);
      const less = await change(more.version, [[jeans, 2]]);
      expect(less.pricing.discount?.amount.amount ?? 0).toBe(0);
    });

    it('is for whatever is below a category, and follows its address', async () => {
      const path = category();
      const { prisma } = shop;
      await prisma.category.create({
        data: {
          path,
          kind: 'category',
          name: `Own ${shop.run}`,
          parentPath: 'men/topwear',
          sizeSet: 'men-tops',
          position: 9_999,
        },
      });
      const own = await shop.addProduct(5, { categoryPath: path });
      const group = await add(scope('categories', 'men/topwear'));
      const exact = await add(scope('categories', path));
      const call = await inBag(own);
      for (const { code } of [group, exact])
        expect(await call('put', '/cart/discount', { code })).toMatchObject({
          status: 200,
          data: { pricing: { discount: { code } } },
        });

      const { data: saved } = await admin('get', `/admin/categories/${path}`);
      const moved = await admin('patch', `/admin/categories/${path}`, {
        ...saved,
        slug: `moved-${shop.run}`,
      });
      expect(moved).toMatchObject({ status: 200 });
      const { data: code } = await admin('get', `/admin/discounts/${exact.id}`);
      expect(code.scope).toEqual({
        type: 'categories',
        ids: [`men/moved-${shop.run}`],
      });
      expect((await call('get', '/cart')).data.pricing.discount).toMatchObject({
        code: exact.code,
      });
    });

    it('keeps what a save leaves out, and copies it', async () => {
      const code = await add(scope('products', shirt, jeans));
      const { scope: _scope, banner: _banner, ...old } = fields(code);
      const saved = await admin('patch', `/admin/discounts/${code.id}`, {
        ...old,
        minSpend: 50_000,
      });
      expect(saved.data).toMatchObject({
        minSpend: 50_000,
        scope: code.scope,
      });
      // The activity log is read by people: no poisha in it.
      const log = await admin(
        'get',
        `/admin/audit?entity=discount&entityId=${code.id}`,
      );
      expect(log.data.items[0].changes).toEqual([
        { field: 'minSpend', before: null, after: '৳500' },
      ]);
      // Free delivery can't be for what the code is still for.
      expect(
        await admin('patch', `/admin/discounts/${code.id}`, {
          ...old,
          kind: 'free_delivery',
          value: 0,
          version: saved.data.version,
        }),
      ).toMatchObject({ status: 422 });
      const { data: copied } = await admin(
        'post',
        '/admin/items/discounts/copy',
        { ids: [code.id] },
      );
      const { data: copy } = await admin(
        'get',
        `/admin/discounts/${copied.done[0].newId}`,
      );
      expect(copy).toMatchObject({ active: false, scope: code.scope });
      await shop.prisma.discount.delete({ where: { id: copy.id } });
    });
  });

  describe('pictures', () => {
    it('shows those of codes that work, and never the code', async () => {
      const [desktop, mobile] = [
        await upload(admin, 'webp'),
        await upload(admin, 'webp', [40, 60]),
      ];
      const banner = {
        desktopImage: desktop.data,
        // What it really is counts, not what somebody says.
        mobileImage: { ...mobile.data, width: 999 },
        href: '/c/men',
      };
      const code = await add({ banner, usageLimit: 1 });
      expect(code.banner).toEqual({ ...banner, mobileImage: mobile.data });
      const mine = async () => {
        const res = await shop.send('get', '/promotions/banners/active');
        expect(res.status).toBe(200);
        expect(JSON.stringify(res.data)).not.toContain(code.code);
        return res.data.find(({ id }: any) => id === code.id);
      };
      expect(await mine()).toEqual({
        id: code.id,
        ...code.banner,
        startsAt: code.startsAt,
        endsAt: null,
      });

      const photo = `/admin/media/${(desktop as any).mediaId}`;
      expect(await admin('delete', photo)).toMatchObject({
        status: 409,
        error: {
          code: 'IN_USE',
          meta: {
            uses: [
              { kind: 'content', id: code.id, label: `Coupon ${code.code}` },
            ],
          },
        },
      });

      // Used up: nobody can have it any more.
      await order(code.code);
      expect(await mine()).toBeUndefined();

      const saved = await admin('patch', `/admin/discounts/${code.id}`, {
        ...fields(code),
        usageLimit: null,
      });
      expect(await mine()).toBeDefined();
      await admin('patch', `/admin/discounts/${code.id}`, {
        ...fields(saved.data),
        banner: null,
      });
      expect(await mine()).toBeUndefined();
      expect((await admin('delete', photo)).status).toBe(204);
    });

    it('takes no picture from elsewhere, and no link out of the shop', async () => {
      const { data: image } = await upload(admin, 'webp');
      const elsewhere = { ...image, src: 'https://elsewhere.com/a.webp' };
      const png = (await upload(admin, 'png')).data;
      const both = (picture: object) => ({
        desktopImage: picture,
        mobileImage: picture,
      });
      for (const banner of [
        { ...both(elsewhere), href: '/c/men' },
        { ...both(png), href: '/c/men' },
        { ...both(image), href: 'https://elsewhere.com' },
        both(image),
        { desktopImage: image, href: '/c/men' },
      ])
        expect(
          (await admin('post', '/admin/discounts', body({ banner }))).status,
        ).toBe(422);
    });

    it('go with a flash sale, which keeps what a save leaves out', async () => {
      const { data: image } = await upload(admin, 'webp');
      const banner = { desktopImage: image, mobileImage: image };
      const sale = {
        title: `Pictures ${shop.run}`,
        startsAt: at(-HOUR),
        endsAt: at(HOUR),
        items: [{ productId: await shop.addProduct(), salePrice: PRICE / 2 }],
      };
      const { data } = await admin('post', '/admin/flash-sales', {
        ...sale,
        perCustomerLimit: 5,
        banner,
      });
      expect(data).toMatchObject({ banner, perCustomerLimit: 5 });
      const saved = await admin('patch', `/admin/flash-sales/${data.id}`, {
        ...sale,
        title: `Renamed ${shop.run}`,
        version: data.version,
      });
      expect(saved.data).toMatchObject({ banner, perCustomerLimit: 5 });
      const running = async () =>
        (await shop.send('get', '/promotions/flash-sales/active')).data.find(
          ({ id }: any) => id === data.id,
        );
      expect((await running()).banner).toEqual(banner);
      await admin('patch', `/admin/flash-sales/${data.id}`, {
        ...sale,
        banner: null,
        version: saved.data.version,
      });
      expect((await running()).banner).toBeNull();
    });
  });

  it('lists the products of a category, for a sale', async () => {
    const list = (id: string) =>
      admin(
        'get',
        `/admin/promotions/category-products?categoryId=${encodeURIComponent(id)}`,
      );
    const draft = await shop.addProduct(5, { status: 'draft' });
    const { data } = await list('men');
    const ids = data.items.map(({ productId }: any) => productId);
    expect(data.total).toBeGreaterThanOrEqual(ids.length);
    expect(ids).toEqual(expect.arrayContaining([shirt, jeans]));
    expect(ids).not.toContain(draft);
    const { data: topwear } = await list('men/topwear');
    expect(topwear.items).toContainEqual({
      productId: shirt,
      name: expect.any(String),
      price: { amount: PRICE, currency: 'BDT' },
    });
    expect(topwear.items).not.toContainEqual(
      expect.objectContaining({ productId: jeans }),
    );
    for (const id of ['men/nothing', 'men/sale'])
      expect(await list(id)).toMatchObject({ status: 422 });
  });

  describe('logo and tab icon', () => {
    const read = async () => (await admin('get', '/admin/settings')).data.store;
    const save = async (extra: object) =>
      admin('patch', '/admin/settings/store', { ...(await read()), ...extra });
    let before: object;
    beforeAll(async () => {
      const row = await shop.prisma.siteSetting.findUniqueOrThrow({
        where: { key: 'store' },
      });
      before = { value: row.value, version: row.version };
    });
    afterAll(async () => {
      await shop.prisma.siteSetting.update({
        where: { key: 'store' },
        data: before,
      });
      await shop.prisma.mediaUsage.deleteMany({
        where: { entityType: 'content', entityId: 'store' },
      });
    });

    it('come from staff who may only change settings', async () => {
      const role = async (permissions: string[]) => {
        const own = await shop.prisma.customRole.create({
          data: {
            id: `rol_${randomUUID().slice(0, 8)}`,
            name: `${permissions[1]} ${shop.run}`,
            permissions,
          },
        });
        const { id, call } = await shop.signIn('viewer');
        await shop.prisma.staff.update({
          where: { id },
          data: { role: own.id },
        });
        return call;
      };
      const settings = await role(['settings.view', 'settings.edit']);
      expect((await upload(settings, 'png')).status).toBe(200);
      const promotions = await role(['promotions.view', 'promotions.edit']);
      expect((await upload(promotions, 'webp')).status).toBe(200);
      const viewer = (await shop.signIn('viewer')).call;
      expect((await upload(viewer, 'png')).status).toBe(403);
    });

    it('are saved, shown and served as what they are', async () => {
      const icon = await upload(admin, 'png', [512, 512]);
      const logo = await upload(admin, 'png', [300, 90]);
      const saved = await save({ icon: icon.data, logo: logo.data });
      expect(saved).toMatchObject({
        status: 200,
        data: { store: { icon: icon.data, logo: logo.data } },
      });
      expect((await shop.send('get', '/content/store')).data).toMatchObject({
        icon: icon.data,
        logo: logo.data,
      });
      const { mediaId } = icon as any;
      const file = (await shop.send('get', `/media/${mediaId}`)).data;
      expect(file.contentType).toBe('image/png');
      expect(
        (await sharp(Buffer.from(file.data, 'base64')).metadata()).format,
      ).toBe('png');

      // The website of before doesn't send them.
      const { logo: _logo, icon: _icon, ...old } = await read();
      const kept = await admin('patch', '/admin/settings/store', old);
      expect(kept.data.store).toMatchObject({
        icon: icon.data,
        logo: logo.data,
      });
      expect((await save({ logo: null })).data.store).toMatchObject({
        icon: icon.data,
        logo: null,
      });
    });

    it('refuses an icon that is not a square PNG of 512', async () => {
      for (const [type, size] of [
        ['png', [512, 500]],
        ['png', [256, 256]],
        ['webp', [512, 512]],
      ] as const) {
        const { data } = await upload(admin, type, [...size]);
        // Whatever it says of itself.
        expect(
          await save({ icon: { ...data, width: 512, height: 512 } }),
        ).toMatchObject({
          status: 422,
          error: { fieldErrors: { icon: ['invalid'] } },
        });
      }
      expect(
        await save({
          logo: {
            src: 'https://elsewhere.com/a.png',
            alt: '',
            width: 1,
            height: 1,
          },
        }),
      ).toMatchObject({ status: 422 });
    });

    it('takes no file that is something else than it says', async () => {
      const bytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>');
      const { data } = await admin('post', '/admin/media/upload-url', {
        contentType: 'image/png',
        bytes: bytes.length,
        width: 512,
        height: 512,
      });
      expect(
        await admin('put', `/admin/media/${data.mediaId}/upload`, {
          contentType: 'image/png',
          data: bytes.toString('base64'),
        }),
      ).toMatchObject({ status: 422 });
    });
  });
});
