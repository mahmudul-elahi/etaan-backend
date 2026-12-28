import { randomUUID } from 'node:crypto';
import { addDays, dhakaDay } from '@src/core/time/dhaka-day.js';
import { UpkeepService } from '@src/modules/upkeep/upkeep.service.js';
import {
  PRICE,
  startConsole,
  type StaffConsole,
} from '../helpers/staff-console.js';

type Person = Awaited<ReturnType<StaffConsole['signIn']>>;

const DAY = 24 * 3_600_000;

/** Stock and purchases, expenses, reports, and what staff use to work together. */
describe('Stock, reports and work (e2e)', () => {
  let shop: StaffConsole;
  let owner: Person;
  let admin: Person;
  let support: Person;
  const today = dhakaDay(new Date());

  beforeAll(async () => {
    shop = await startConsole();
    owner = await shop.signIn('owner');
    admin = await shop.signIn('admin');
    support = await shop.signIn('support');
  });
  afterAll(async () => {
    const mine = { contains: shop.run };
    await shop.prisma.expense.deleteMany({ where: { note: mine } });
    await shop.prisma.repeatingExpense.deleteMany({ where: { note: mine } });
    await shop.prisma.messageTemplate.deleteMany({ where: { name: mine } });
    await shop.close();
    await shop.prisma.customRole.deleteMany({ where: { name: mine } });
  });

  const upkeep = () => shop.app.get(UpkeepService, { strict: false });

  describe('stock', () => {
    it('lists what runs out and corrects what was counted, all or nothing', async () => {
      const id = await shop.addProduct(2);
      const [m, l] = [`${id}-white-M`, `${id}-white-L`];
      const { data } = await admin.call('get', `/admin/stock?stock=low&q=${m}`);
      expect(data.items).toMatchObject([
        { skuId: m, productId: id, qty: 2, threshold: 2, image: {} },
      ]);
      const count = (lines: object[]) =>
        admin.call('post', '/admin/stock/count', { lines, note: 'Shelf 3' });
      expect(
        await count([
          { skuId: m, expected: 2, counted: 9 },
          { skuId: l, expected: 5, counted: 5 },
        ]),
      ).toMatchObject({ status: 409, error: { code: 'STOCK_CHANGED' } });
      expect(
        (
          await count([
            { skuId: m, expected: 2, counted: 9 },
            { skuId: l, expected: 2, counted: 2 },
          ])
        ).data,
      ).toEqual({ corrected: 1 });
      const { data: product } = await admin.call(
        'get',
        `/admin/products/${id}`,
      );
      const history = await admin.call(
        'get',
        `/admin/stock/history?reason=count&q=${encodeURIComponent(product.name)}`,
      );
      expect(history.data.items).toMatchObject([
        {
          change: 7,
          left: 9,
          note: 'Shelf 3',
          order: null,
          item: { skuId: m, options: expect.stringMatching(/ · M$/) },
        },
      ]);
    });

    it('writes down what was damaged or found, once, and only what adds up', async () => {
      const id = await shop.addProduct(10);
      const [m, l] = [`${id}-white-M`, `${id}-white-L`];
      const adjust = (body: object, headers?: object) =>
        admin.call(
          'post',
          '/admin/stock/adjust',
          { reason: 'damaged', note: '', ...body },
          headers,
        );
      const lines = [
        { skuId: m, expected: 10, change: -2 },
        { skuId: l, expected: 10, change: 3 },
      ];
      const key = { 'idempotency-key': randomUUID() };
      for (let n = 0; n < 2; n += 1)
        expect(await adjust({ lines }, key)).toMatchObject({
          status: 200,
          data: { changed: 2 },
        });
      const { data } = await admin.call('get', `/admin/stock?q=${id}`);
      expect(
        data.items.map(({ skuId, qty }: any) => [skuId, qty]).sort(),
      ).toEqual([
        [l, 13],
        [m, 8],
      ]);

      expect(
        await adjust({
          lines: [
            { skuId: l, expected: 13, change: 1 },
            { skuId: m, expected: 10, change: -1 },
          ],
        }),
      ).toMatchObject({
        status: 409,
        error: { code: 'STOCK_CHANGED', meta: { skuIds: [m] } },
      });
      const line = { skuId: m, expected: 8, change: -1 };
      for (const wrong of [
        { lines: [{ ...line, change: -9 }] },
        { lines: [{ ...line, change: 0 }] },
        { lines: [line, line] },
        { lines: [] },
        { lines: [line], reason: 'count' },
        { lines: [line], reason: 'other' },
      ])
        expect((await adjust(wrong)).status).toBe(422);
      expect(
        await adjust({ lines: [line], reason: 'other', note: 'For a photo' }),
      ).toMatchObject({ status: 200 });

      const name = encodeURIComponent(data.items[0].productName);
      const history = async (reason: string) =>
        (
          await admin.call(
            'get',
            `/admin/stock/history?reason=${reason}&q=${name}`,
          )
        ).data.items;
      expect(await history('damaged')).toHaveLength(2);
      expect(await history('other')).toMatchObject([
        { change: -1, left: 7, note: 'For a photo', order: null },
      ]);
      const viewer = await shop.signIn('viewer');
      expect(
        (
          await viewer.call('post', '/admin/stock/adjust', {
            lines: [line],
            reason: 'lost',
            note: '',
          })
        ).status,
      ).toBe(403);
    });

    it('receives a purchase once, and works out what a piece costs', async () => {
      const id = await shop.addProduct(5, { cost: 40_000 });
      const { data: supplier } = await admin.call('post', '/admin/suppliers', {
        name: `Supplier ${shop.run}`,
        phone: '',
        email: '',
        address: '',
        note: '',
        active: true,
      });
      const body = {
        supplierId: supplier.id,
        date: today,
        extraCost: 10_000,
        note: '',
        lines: [{ skuId: `${id}-white-M`, qty: 10, cost: 50_000 }],
      };
      const made = await admin.call('post', '/admin/purchases', body);
      expect(made).toMatchObject({
        status: 201,
        data: {
          status: 'draft',
          number: expect.stringMatching(/^PO-\d{5}$/),
          pieces: 10,
          total: { amount: 510_000 },
          received: null,
        },
      });
      const path = `/admin/purchases/${made.data.id}`;
      const results = await Promise.all(
        [1, 2].map(() => admin.call('post', `${path}/receive`, { version: 1 })),
      );
      expect(results.map(({ status }) => status).sort((a, b) => a - b)).toEqual(
        [200, 409],
      );
      // (10 × 400 + 10 × 510) ÷ 20, the ten old ones in M and L together.
      expect(
        (await admin.call('get', `/admin/products/${id}/cost`)).data,
      ).toEqual({ cost: 45_500 });
      expect(
        (await admin.call('patch', path, { ...body, version: 2 })).error?.code,
      ).toBe('PURCHASE_CLOSED');
      const { data: row } = await admin.call(
        'get',
        `/admin/suppliers/${supplier.id}`,
      );
      expect(row).toMatchObject({
        purchases: 1,
        spent: { amount: 510_000 },
        recent: [{ id: made.data.id }],
      });
      const { data } = await admin.call('post', '/admin/items/purchases/copy', {
        ids: [made.data.id],
      });
      expect(
        (await admin.call('get', `/admin/purchases/${data.done[0].newId}`))
          .data,
      ).toMatchObject({ status: 'draft', pieces: 10, received: null });
      const removal = await admin.call(
        'post',
        '/admin/items/purchases/delete',
        {
          ids: [made.data.id, data.done[0].newId],
        },
      );
      expect(removal.data).toMatchObject({
        done: [{ id: data.done[0].newId }],
        failed: [{ code: 'PURCHASE_CLOSED' }],
      });
      // No cost where other people look.
      const slug = (await admin.call('get', `/admin/products/${id}`)).data.slug;
      const shown = await shop.send('get', `/catalog/products/${slug}`);
      expect(JSON.stringify(shown.data)).not.toContain('"cost"');
    });
  });

  describe('expenses', () => {
    it('adds them up over all pages, and none of tomorrow', async () => {
      const { data: lists } = await admin.call('get', '/admin/lists');
      const category = lists.lists.find(
        ({ kind }: any) => kind === 'expense-kinds',
      ).items[0].id;
      const body = {
        date: '2020-02-03',
        category,
        amount: 25_000,
        note: `Tape ${shop.run}`,
      };
      const made = await admin.call('post', '/admin/expenses', body);
      expect(made.status).toBe(201);
      expect(
        (
          await admin.call('post', '/admin/expenses', {
            ...body,
            date: dhakaDay(new Date(Date.now() + DAY)),
          })
        ).status,
      ).toBe(422);
      const inMonth = '/admin/expenses?from=2020-02-01&to=2020-02-29';
      expect((await admin.call('get', inMonth)).data).toMatchObject({
        total: 1,
        sum: { amount: 25_000 },
      });
      expect((await support.call('get', inMonth)).status).toBe(403);
      await admin.call('delete', `/admin/expenses/${made.data.id}`);
      expect((await admin.call('get', inMonth)).data.sum.amount).toBe(0);
    });

    it('adds an expense of every month on its day, exactly once', async () => {
      const note = `Rent ${shop.run}`;
      const day = Math.min(28, Number(today.slice(-2)));
      const made = await admin.call('post', '/admin/repeating-expenses', {
        category: 'rent',
        amount: 100_000,
        note,
        day,
        active: true,
      });
      expect(made.status).toBe(201);
      // As if it had waited since the month before.
      await shop.prisma.repeatingExpense.update({
        where: { id: made.data.id },
        data: { nextOn: today },
      });
      await Promise.all([upkeep().doWhatIsDue(), upkeep().doWhatIsDue()]);
      expect(
        await shop.prisma.expense.findMany({ where: { note } }),
      ).toMatchObject([{ day: today, amount: 100_000 }]);
      const { data } = await admin.call('get', '/admin/repeating-expenses');
      const row = data.items.find(({ id }: any) => id === made.data.id);
      expect(row.nextOn > today).toBe(true);
      const paused = await admin.call(
        'patch',
        `/admin/repeating-expenses/${row.id}`,
        {
          category: 'rent',
          amount: 100_000,
          note,
          day,
          active: false,
          version: row.version,
        },
      );
      expect(paused.data.nextOn).toBeNull();
    });
  });

  describe('reports', () => {
    it('says how long the stock lasts, and what it is worth to those who may know', async () => {
      const known = await shop.addProduct(10, { cost: 60_000 });
      const unknown = await shop.addProduct(4, { categoryPath: 'men/jeans' });
      await shop.addProduct(4, { status: 'archived' });
      await shop.order(admin.call, [{ skuId: `${known}-white-M`, qty: 4 }]);
      const report = async (call: typeof owner.call, query: string) => {
        const res = await call('get', `/admin/reports/stock?${query}`);
        expect(res).toMatchObject({ status: 200 });
        return res.data;
      };
      const week = `from=${addDays(today, -6)}&to=${today}`;
      const all = await report(owner.call, week);
      const row = (key: string, of = all) =>
        of.rows.find((each: any) => each.key === key);
      // 16 left, 4 sold in 7 days.
      expect(row(known)).toMatchObject({
        inStock: 16,
        value: 16 * 60_000,
        sold: 4,
        daysLeft: 28,
      });
      expect(row(unknown)).toMatchObject({
        inStock: 8,
        value: null,
        sold: 0,
        daysLeft: null,
      });
      expect(all.totals.unknownCost).toBeGreaterThan(0);
      const { data: stock } = await owner.call(
        'get',
        `/admin/stock?q=${known}`,
      );
      expect(
        stock.items.reduce((sum: number, { qty }: any) => sum + qty, 0),
      ).toBe(16);
      // Days to come sold nothing yet: they don't make it last longer.
      const ahead = await report(
        owner.call,
        `from=${addDays(today, -6)}&to=${addDays(today, 7)}`,
      );
      expect(row(known, ahead).daysLeft).toBe(28);

      const shirts = await report(owner.call, `${week}&categoryId=men/topwear`);
      expect(row(known, shirts)).toBeDefined();
      expect(row(unknown, shirts)).toBeUndefined();
      const one = await report(owner.call, `${week}&productId=${known}`);
      expect(one.rows).toMatchObject([
        {
          key: `${known}-white-M`,
          colour: 'white',
          size: 'M',
          inStock: 6,
          sold: 4,
          daysLeft: 10,
        },
        {
          key: `${known}-white-L`,
          colour: 'white',
          size: 'L',
          inStock: 10,
          sold: 0,
          daysLeft: null,
        },
      ]);
      expect(one.totals).toEqual({
        inStock: 16,
        value: 16 * 60_000,
        sold: 4,
        unknownCost: 0,
      });
      for (const wrong of ['categoryId=men/new', 'productId=prd_nothing'])
        expect(
          (await owner.call('get', `/admin/reports/stock?${week}&${wrong}`))
            .status,
        ).toBe(422);

      const manager = await shop.signIn('orderManager');
      const theirs = await report(manager.call, week);
      expect(row(known, theirs)).not.toHaveProperty('value');
      expect(theirs.totals).not.toHaveProperty('value');
      expect(theirs.totals).not.toHaveProperty('unknownCost');
    });

    it('counts the same sales as the dashboard, in every report', async () => {
      const id = await shop.addProduct(20, { cost: 60_000 });
      const made = await shop.order(admin.call, [
        { skuId: `${id}-white-M`, qty: 2 },
      ]);
      await shop.order(admin.call, [
        { skuId: `${await shop.addProduct()}-white-L`, qty: 1 },
      ]);
      const cancelled = await shop.order(admin.call, [
        { skuId: `${id}-white-M`, qty: 1 },
      ]);
      await shop.move(admin.call, cancelled.id, 'cancelled');
      const period = `from=${today}&to=${today}`;
      const { data: overview } = await owner.call(
        'get',
        `/admin/overview?range=custom&${period}`,
      );
      const kpi = (key: string) =>
        overview.kpis.find((entry: any) => entry.key === key)?.value;
      const report = async (kind: string) => {
        const res = await owner.call('get', `/admin/reports/${kind}?${period}`);
        expect({ kind, status: res.status }).toEqual({ kind, status: 200 });
        return res.data;
      };
      for (const kind of [
        'sales-by-day',
        'sales-by-category',
        'sales-by-product',
        'sales-by-variant',
        'sales-by-district',
        'profit-by-day',
        'profit-by-product',
      ])
        expect({ kind, sales: (await report(kind)).totals.sales }).toEqual({
          kind,
          sales: kpi('sales'),
        });
      const { rows } = await report('profit-by-product');
      expect(rows.find(({ key }: any) => key === id)).toMatchObject({
        items: 2,
        sales: made.pricing.subtotal.amount,
        cost: 120_000,
        profit: 2 * PRICE - 120_000,
      });
      expect(rows).toContainEqual(
        expect.objectContaining({ items: 1, cost: null }),
      );
      expect(await report('couriers')).toMatchObject({ truncated: false });
      expect(overview.ordersBySource).toContainEqual(
        expect.objectContaining({ source: 'phone' }),
      );
      expect(overview.bestSizes.length).toBeGreaterThan(0);

      // What it cost is for the owner and admins.
      const manager = await shop.signIn('orderManager');
      const theirs = await manager.call('get', '/admin/overview');
      expect(theirs.data.kpis.map(({ key }: any) => key)).not.toContain(
        'profit',
      );
      expect(
        (await manager.call('get', `/admin/reports/profit-by-day?${period}`))
          .status,
      ).toBe(403);
      expect(
        (await owner.call('get', `/admin/reports/nonsense?${period}`)).status,
      ).toBe(404);
      expect(
        (
          await owner.call(
            'get',
            '/admin/reports/sales-by-day?from=2020-01-01&to=2026-01-01',
          )
        ).status,
      ).toBe(422);
    });
  });

  describe('tasks and the bell', () => {
    const bell = async (person: Person) =>
      (await person.call('get', '/admin/notifications')).data;

    it('tells the person once when they get a task and once when it is due', async () => {
      await support.call('post', '/admin/notifications/read', {
        upTo: new Date().toISOString(),
      });
      const made = await admin.call('post', '/admin/tasks', {
        text: 'Pack the box',
        dueAt: new Date(Date.now() - 1000).toISOString(),
        personId: support.id,
        about: null,
      });
      expect(made).toMatchObject({
        status: 201,
        data: { person: { id: support.id }, doneAt: null, about: null },
      });
      const { id } = made.data;
      const rings = async () =>
        (await bell(support)).items.filter(
          ({ targetId }: any) => targetId === id,
        );
      expect(await rings()).toMatchObject([{ kind: 'task', unread: true }]);
      await upkeep().doWhatIsDue();
      await upkeep().doWhatIsDue();
      expect(await rings()).toHaveLength(2);
      // Nobody else hears of it.
      expect(JSON.stringify(await bell(owner))).not.toContain(id);
      const read = await support.call('post', '/admin/notifications/read', {
        upTo: new Date().toISOString(),
      });
      expect(read.data.unread).toBe(0);

      const mine = await support.call('get', '/admin/tasks');
      expect(mine.data).toMatchObject({
        items: [{ id }],
        counts: { mine: 1 },
      });
      await support.call('post', `/admin/tasks/${id}/done`, { done: true });
      expect((await support.call('get', '/admin/tasks')).data.items).toEqual(
        [],
      );
      const { data: done } = await admin.call('get', '/admin/tasks?view=done');
      expect(done.items[0].id).toBe(id);
    });

    it('keeps the text of a task out of the audit log', async () => {
      const { data } = await admin.call('post', '/admin/tasks', {
        text: `Secret ${shop.run}`,
        dueAt: null,
        personId: admin.id,
        about: { kind: 'products', id: await shop.addProduct() },
      });
      expect(data.about.label).toContain('Shirt');
      await admin.call('post', '/admin/items/tasks/delete', { ids: [data.id] });
      const log = await shop.prisma.auditEntry.findMany({
        where: { entityId: data.id },
      });
      expect(log).toHaveLength(2);
      expect(JSON.stringify(log)).not.toContain('Secret');
      const { data: bin } = await admin.call('get', '/admin/bin?kind=tasks');
      expect(bin.items[0].name).toBe(`Secret ${shop.run}`);
    });

    it('rings for low stock, only for those who refill it', async () => {
      const id = await shop.addProduct(3);
      await shop.order(admin.call, [{ skuId: `${id}-white-M`, qty: 1 }]);
      const has = async (person: Person) =>
        (await bell(person)).items.some(
          ({ kind, targetId }: any) => kind === 'lowStock' && targetId === id,
        );
      expect(await has(admin)).toBe(true);
      expect(await has(support)).toBe(false);
    });
  });

  it('names an own role in the activity log', async () => {
    const own = await shop.prisma.customRole.create({
      data: {
        id: `rol_${randomUUID().slice(0, 8)}`,
        name: `Packers ${shop.run}`,
        permissions: ['orders.view'],
      },
    });
    const { id } = await shop.signIn('support');
    const saved = await owner.call('patch', `/admin/staff/${id}`, {
      name: 'Somebody',
      role: own.id,
      active: true,
      version: 1,
    });
    expect(saved.status).toBe(200);
    const { data } = await owner.call(
      'get',
      `/admin/audit?entity=staff&entityId=${id}`,
    );
    expect(data.items[0].changes).toEqual([
      { field: 'role', before: 'support', after: own.name },
      // Whose name it was stays out.
      { field: 'name', before: null, after: null },
    ]);
  });

  it('keeps message templates, with the known words only', async () => {
    const body = {
      name: `Hello ${shop.run}`,
      text: 'Dear {name},\norder {number}: {toPay}',
    };
    const made = await admin.call('post', '/admin/messages', body);
    expect(made.status).toBe(201);
    expect(
      (await admin.call('post', '/admin/messages', body)).error?.code,
    ).toBe('NAME_TAKEN');
    const path = `/admin/messages/${made.data.id}`;
    expect(
      (
        await admin.call('patch', path, {
          ...body,
          text: 'Pay {price}',
          version: 1,
        })
      ).status,
    ).toBe(422);
    // Whoever talks to customers reads them, and doesn't change them.
    expect((await support.call('get', '/admin/messages')).status).toBe(200);
    expect(
      (await support.call('patch', path, { ...body, version: 1 })).status,
    ).toBe(403);
  });
});
