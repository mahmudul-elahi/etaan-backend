import { startConsole, type StaffConsole } from '../helpers/staff-console.js';

type Call = Awaited<ReturnType<StaffConsole['signIn']>>['call'];

/** Customers in the staff console: their record, their notes, and everything that is erased. */
describe('Customers (e2e)', () => {
  let shop: StaffConsole;
  let owner: Call;
  let support: Call;
  let sku: string;

  beforeAll(async () => {
    shop = await startConsole();
    owner = (await shop.signIn('owner')).call;
    support = (await shop.signIn('support')).call;
    sku = `${await shop.addProduct(100)}-white-M`;
  });
  afterAll(() => shop.close());

  const order = (phone: string, extra: object = {}) =>
    shop.order(owner, [{ skuId: sku, qty: 1 }], { phone, ...extra });
  const idOf = async (phone: string) => {
    const { data } = await owner(
      'get',
      `/admin/customers?q=${encodeURIComponent(phone)}`,
    );
    expect(data.items).toHaveLength(1);
    return data.items[0].id as string;
  };

  it('adds up what a customer ordered and finds them by phone', async () => {
    const phone = shop.newPhone();
    const first = await order(phone);
    await shop.move(owner, first.id, 'packed', 'shipped', 'delivered');
    const second = await order(phone);
    await shop.move(
      owner,
      second.id,
      'packed',
      'shipped',
      'delivery_failed',
      'returned',
    );
    const { data } = await owner(
      'get',
      `/admin/customers?q=${phone.replace('+88', '')}`,
    );
    expect(data).toMatchObject({
      total: 1,
      items: [
        {
          phone,
          orders: 2,
          refused: 1,
          spent: { amount: first.pricing.total.amount },
          blocked: false,
        },
      ],
    });
    const { data: one } = await support(
      'get',
      `/admin/customers/${data.items[0].id}`,
    );
    expect(one.recentOrders).toHaveLength(2);
    // Both went to the same place.
    expect(one.addresses).toHaveLength(1);
  });

  it('keeps a name staff gave, also after an order', async () => {
    const phone = shop.newPhone();
    const body = { name: 'Rahima Begum', phone, email: null, tags: ['VIP'] };
    const made = await support('post', '/admin/customers', body);
    expect(made).toMatchObject({
      status: 201,
      data: { group: 'new', tags: ['VIP'], firstOrderAt: null },
    });
    expect(await support('post', '/admin/customers', body)).toMatchObject({
      status: 409,
      error: { code: 'PHONE_TAKEN', meta: { id: made.data.id } },
    });
    await order(phone);
    expect(
      (await owner('get', `/admin/customers/${made.data.id}`)).data,
    ).toMatchObject({ name: 'Rahima Begum', orders: 1 });
    // Only the owner may take all of them out.
    expect((await support('get', '/admin/customers/export')).status).toBe(403);
    const { data } = await owner(
      'get',
      `/admin/customers/export?q=${phone.slice(-9)}`,
    );
    expect(data.items).toHaveLength(1);
  });

  it('lets people change their own notes only', async () => {
    const phone = shop.newPhone();
    await order(phone);
    const id = await idOf(phone);
    const path = `/admin/customers/${id}/notes`;
    const { data } = await support('post', path, { text: 'Calls back late' });
    const [note] = data.notes;
    expect(note).toMatchObject({ text: 'Calls back late', mine: true });
    expect(
      (await owner('patch', `${path}/${note.id}`, { text: 'x' })).status,
    ).toBe(403);
    expect((await support('delete', `${path}/${note.id}`)).status).toBe(204);
  });

  it('takes no order from a blocked number', async () => {
    const phone = shop.newPhone();
    await order(phone);
    const id = await idOf(phone);
    const { data } = await owner('get', `/admin/customers/${id}`);
    const path = `/admin/customers/${id}/block`;
    expect(
      await owner('post', path, { blocked: true, version: data.version }),
    ).toMatchObject({ status: 422 });
    const blocked = await owner('post', path, {
      blocked: true,
      reason: 'Sends everything back',
      version: data.version,
    });
    expect(blocked.data).toMatchObject({ blocked: true, group: 'risky' });
    const refused = await owner('post', '/admin/orders', {
      source: 'phone',
      lines: [{ skuId: sku, qty: 1 }],
      address: shop.addressOf(phone),
      discount: null,
      note: '',
      confirmed: false,
      total: 0,
    });
    expect(refused.error?.code).toBe('PHONE_BLOCKED');
  });

  it('erases a person everywhere, and keeps the sale', async () => {
    const phone = shop.newPhone();
    const open = await order(phone);
    const id = await idOf(phone);
    await owner('post', '/admin/tasks', {
      text: 'Call Test Customer',
      dueAt: null,
      personId: (await shop.signIn('admin')).id,
      about: { kind: 'customers', id },
    });
    const version = async () =>
      (await owner('get', `/admin/customers/${id}`)).data.version as number;
    const path = `/admin/customers/${id}/erase`;
    expect(
      await owner('post', path, { version: await version() }),
    ).toMatchObject({ status: 409, error: { code: 'OPEN_ORDERS' } });
    await shop.move(owner, open.id, 'packed', 'shipped', 'delivered');
    const block = await owner('post', `/admin/customers/${id}/block`, {
      blocked: true,
      reason: 'x',
      version: await version(),
    });
    // Admins may not.
    const admin = (await shop.signIn('admin')).call;
    const body = { version: block.data.version };
    expect((await admin('post', path, body)).status).toBe(403);
    expect((await owner('post', path, body)).status).toBe(204);

    expect((await owner('get', `/admin/customers/${id}`)).status).toBe(404);
    const row = await shop.prisma.order.findUniqueOrThrow({
      where: { id: open.id },
    });
    expect(row).toMatchObject({
      name: '',
      phone: '',
      street: '',
      total: open.pricing.total.amount,
      districtCode: 'dhaka',
    });
    const log = await shop.prisma.auditEntry.findMany({
      where: { entityId: { in: [id, open.id] } },
    });
    expect(log.length).toBeGreaterThan(3);
    expect(JSON.stringify(log)).not.toContain(phone);
    expect(JSON.stringify(log)).not.toContain('Test Customer');
    expect(await shop.prisma.task.count({ where: { aboutId: id } })).toBe(0);
    expect(
      await shop.prisma.notification.count({
        where: { label: { contains: 'Test Customer' } },
      }),
    ).toBe(0);
    // The number stays blocked, though nobody can read it any more.
    const again = await owner('post', '/admin/orders', {
      source: 'phone',
      lines: [{ skuId: sku, qty: 1 }],
      address: shop.addressOf(phone),
      discount: null,
      note: '',
      confirmed: false,
      total: 0,
    });
    expect(again.error?.code).toBe('PHONE_BLOCKED');
    await shop.prisma.order.delete({ where: { id: open.id } });
  });

  it('joins two records of one person', async () => {
    const [phone, other] = [shop.newPhone(), shop.newPhone()];
    for (const each of [phone, other]) {
      const { id } = await order(each);
      await shop.move(owner, id, 'packed', 'shipped', 'delivered');
    }
    const id = await idOf(phone);
    const preview = await owner('post', `/admin/customers/${id}/join/preview`, {
      phone: other,
    });
    expect(preview.status).toBe(200);
    const otherId = await idOf(other);
    const { data: mine } = await owner('get', `/admin/customers/${id}`);
    const { data: theirs } = await owner('get', `/admin/customers/${otherId}`);
    const joined = await owner('post', `/admin/customers/${id}/join`, {
      otherId,
      otherVersion: theirs.version,
      version: mine.version,
    });
    expect(joined).toMatchObject({ status: 200, data: { orders: 2 } });
    // The other number leads to the same record from now on.
    expect(await idOf(other)).toBe(id);
    await order(other);
    expect((await owner('get', `/admin/customers/${id}`)).data.orders).toBe(3);
  });
});
