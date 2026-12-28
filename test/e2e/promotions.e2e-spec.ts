import {
  PRICE,
  startConsole,
  type StaffConsole,
} from '../helpers/staff-console.js';

type Call = Awaited<ReturnType<StaffConsole['signIn']>>['call'];

const HOUR = 3_600_000;
const at = (ms: number) => new Date(Date.now() + ms).toISOString();

/** Discount codes and flash sales, as staff make them and as the shop counts them. */
describe('Promotions (e2e)', () => {
  let shop: StaffConsole;
  let admin: Call;
  const codes: string[] = [];

  beforeAll(async () => {
    shop = await startConsole();
    admin = (await shop.signIn('admin')).call;
  });
  afterAll(async () => {
    await shop.prisma.discount.deleteMany({
      where: { OR: codes.map((code) => ({ code: { startsWith: code } })) },
    });
    await shop.prisma.flashSale.deleteMany({
      where: { title: { contains: shop.run } },
    });
    await shop.close();
  });

  const codeOf = (prefix: string) => {
    const code = `${prefix}${shop.run}`.toUpperCase();
    codes.push(code);
    return code;
  };
  const discount = (extra: object = {}) => ({
    code: codeOf('T'),
    kind: 'percent',
    value: 15,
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
  const inBag = async (skuId: string, qty: number) => {
    const session = { 'x-cart-session': crypto.randomUUID() };
    await shop.send('post', '/cart/items', { skuId, qty }, session);
    return (code: string) =>
      shop.send('put', '/cart/discount', { code }, session);
  };

  it('makes a code that works in the bag at once, and refuses it twice', async () => {
    const body = discount();
    const made = await admin('post', '/admin/discounts', body);
    expect(made).toMatchObject({
      status: 201,
      data: { code: body.code, status: 'active', used: 0, version: 1 },
    });
    expect(
      await admin('post', '/admin/discounts', {
        ...body,
        code: body.code.toLowerCase(),
      }),
    ).toMatchObject({ status: 409, error: { code: 'CODE_TAKEN' } });
    const apply = await inBag(`${await shop.addProduct()}-white-M`, 2);
    const { data } = await apply(body.code.toLowerCase());
    expect(JSON.stringify(data)).toContain(`"amount":${PRICE * 2 * 0.15}`);

    // Off: the bag doesn't say why, so nobody can guess codes.
    await admin('post', '/admin/items/discounts/off', {
      ids: [made.data.id],
    });
    const log = await admin(
      'get',
      `/admin/audit?entity=discount&entityId=${made.data.id}`,
    );
    expect(log.data.items[0].changes).toEqual([
      { field: 'active', before: 'yes', after: 'no' },
    ]);
    const off = await apply(body.code);
    const unknown = await apply('NOSUCHCODE');
    expect(off.error?.code).toBe(unknown.error?.code);
    expect(off.error?.code).toBeDefined();
  });

  it('refuses a value that makes no sense', async () => {
    for (const extra of [
      { value: 95 },
      { kind: 'amount', value: 150 },
      { kind: 'free_delivery', value: 10 },
      { endsAt: at(-2 * HOUR) },
    ])
      expect(
        (
          await admin('post', '/admin/discounts', {
            ...discount(extra),
            code: 'BADVALUE',
          })
        ).status,
      ).toBe(422);
  });

  it('copies a code switched off, and deletes one nobody used', async () => {
    const { data: made } = await admin(
      'post',
      '/admin/discounts',
      discount({ code: codeOf('LONGESTCODEXX').slice(0, 20) }),
    );
    const { data } = await admin('post', '/admin/items/discounts/copy', {
      ids: [made.id],
    });
    const { newId } = data.done[0];
    expect(
      (await admin('get', `/admin/discounts/${newId}`)).data,
    ).toMatchObject({
      code: `${made.code.slice(0, 16)}COPY`,
      active: false,
      status: 'off',
    });
    expect((await admin('delete', `/admin/discounts/${newId}`)).status).toBe(
      204,
    );
  });

  it('sells at the flash price while a sale runs, and ends it', async () => {
    const id = await shop.addProduct(10);
    const body = {
      title: `Flash ${shop.run}`,
      startsAt: at(-HOUR),
      endsAt: at(HOUR),
      perCustomerLimit: 2,
      items: [{ productId: id, salePrice: PRICE / 2 }],
    };
    const made = await admin('post', '/admin/flash-sales', body);
    expect(made.status).toBe(201);
    const lines = [{ skuId: `${id}-white-M`, qty: 1 }];
    const priceNow = async () =>
      (
        await admin('post', '/admin/orders/quote', {
          lines,
          districtCode: 'dhaka',
          discount: null,
        })
      ).data.lines[0].unitPrice.amount as number;
    expect(await priceNow()).toBe(PRICE / 2);
    // A product is in one sale at a time.
    const second = await admin('post', '/admin/flash-sales', {
      ...body,
      title: `Second ${shop.run}`,
    });
    expect(second.status).toBeGreaterThanOrEqual(400);
    // Dearer than it is: no sale.
    expect(
      (
        await admin('post', '/admin/flash-sales', {
          ...body,
          title: `Dear ${shop.run}`,
          items: [{ productId: await shop.addProduct(), salePrice: PRICE * 2 }],
        })
      ).status,
    ).toBeGreaterThanOrEqual(400);
    expect(
      (await admin('post', `/admin/flash-sales/${made.data.id}/end`)).status,
    ).toBe(200);
    expect(await priceNow()).toBe(PRICE);
  });
});
