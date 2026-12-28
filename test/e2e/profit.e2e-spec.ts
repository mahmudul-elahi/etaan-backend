import {
  PRICE,
  startConsole,
  type StaffConsole,
} from '../helpers/staff-console.js';

type Call = Awaited<ReturnType<StaffConsole['signIn']>>['call'];

const COST = 60_000;

/**
 * What returns do to the profit. Every test has days of its own, long before the shop opened, so
 * the reports of those days hold nothing else.
 */
describe('Profit after returns (e2e)', () => {
  let shop: StaffConsole;
  let owner: Call;
  let shirt: string;
  let polo: string;

  beforeAll(async () => {
    shop = await startConsole();
    owner = (await shop.signIn('owner')).call;
    shirt = await shop.addProduct(100, { cost: COST });
    polo = await shop.addProduct(100, { cost: COST });
  });
  afterAll(() => shop.close());

  const done = async (...call: Parameters<Call>) => {
    const answer = await owner(...call);
    expect(answer).toMatchObject({ status: expect.toSatisfy((s) => s < 300) });
    return answer.data;
  };

  /** A shirt and a polo, ordered on this day. */
  const order = async (day: string, extra: object = {}) => {
    const lines = [shirt, polo].map((id) => ({
      skuId: `${id}-white-M`,
      qty: 1,
    }));
    const made = await shop.order(owner, lines, extra);
    await shop.prisma.order.update({
      where: { id: made.id },
      data: { placedAt: noon(day) },
    });
    return made;
  };
  const deliver = (id: string) =>
    shop.move(owner, id, 'packed', 'shipped', 'delivered');

  /** These items of the order come back on this day; `restock`: they go on the shelf. */
  const sendBack = async (
    day: string,
    orderId: string,
    items: number[],
    { restock = true, newSkuId }: { restock?: boolean; newSkuId?: string } = {},
  ) => {
    const { lines } = await done('get', `/admin/orders/${orderId}`);
    const opened = await done('post', '/admin/returns', {
      orderId,
      kind: newSkuId ? 'exchange' : 'return',
      note: '',
      lines: items.map((index) => ({
        lineId: lines[index].id,
        qty: 1,
        reason: 'size',
        ...(newSkuId && { newSkuId }),
      })),
    });
    const received = await done('post', `/admin/returns/${opened.id}/receive`, {
      lines: opened.lines.map(({ lineId }: any) => ({ lineId, restock })),
      version: opened.version,
    });
    await shop.prisma.stockChange.updateMany({
      where: { note: opened.number },
      data: { at: noon(day) },
    });
    return received;
  };

  /** The refund is approved, if need be asked for, and paid on this day. */
  const refund = async (day: string, entry: any, amount?: number) => {
    const path = `/admin/returns/${entry.id}/refund`;
    let { version } = entry;
    if (amount)
      ({ version } = await done('post', path, {
        amount,
        method: 'cash',
        number: null,
        version,
      }));
    ({ version } = await done('post', `${path}/decision`, {
      approve: true,
      reason: '',
      version,
    }));
    await done('post', `${path}/paid`, { reference: '', version });
    await shop.prisma.payment.updateMany({
      where: { returnId: entry.id },
      data: { at: noon(day) },
    });
  };

  /**
   * The totals of these days. Both reports and the overview say the same; the report by day also
   * takes off the courier's fees and the expenses.
   */
  const profitOf = async (from: string, to = from) => {
    const period = `from=${from}&to=${to}`;
    const [byDay, byProduct, overview] = await Promise.all([
      done('get', `/admin/reports/profit-by-day?${period}`),
      done('get', `/admin/reports/profit-by-product?${period}`),
      done('get', `/admin/overview?range=custom&${period}`),
    ]);
    const { orders: _o, fees, expenses, profit, ...shared } = byDay.totals;
    const gross = profit + fees + expenses;
    const { items: _i, ...sameByProduct } = byProduct.totals;
    expect(sameByProduct).toEqual({ ...shared, profit: gross });
    expect(
      overview.kpis.find(({ key }: any) => key === 'profit'),
    ).toMatchObject({ value: gross });
    const { sales, refunds, cost, returnedCost } = shared;
    expect(gross).toBe(sales - refunds - cost + returnedCost);
    const ofProduct = (id: string) =>
      byProduct.rows.find(({ key }: any) => key === id);
    return { sales, refunds, cost, returnedCost, gross, ofProduct };
  };

  it('takes a partial refund off, and gives back the cost only of what is on the shelf', async () => {
    const day = '2019-03-01';
    const { id, pricing } = await order(day);
    await deliver(id);
    const before = await profitOf(day);
    expect(before).toMatchObject({
      sales: pricing.total.amount,
      refunds: 0,
      cost: 2 * COST,
      returnedCost: 0,
    });

    await refund(day, await sendBack(day, id, [0]), 70_000);
    const partly = await profitOf(day);
    expect(partly).toMatchObject({
      sales: before.sales,
      refunds: 70_000,
      cost: before.cost,
      returnedCost: COST,
      gross: before.gross - 70_000 + COST,
    });
    expect(partly.ofProduct(shirt)).toMatchObject({
      sales: PRICE,
      refunds: 70_000,
      cost: COST,
      returnedCost: COST,
      profit: PRICE - 70_000,
    });
    expect(partly.ofProduct(polo)).toMatchObject({
      refunds: 0,
      returnedCost: 0,
      profit: PRICE - COST,
    });

    // The other one is damaged: the shop lost what it cost.
    await refund(day, await sendBack(day, id, [1], { restock: false }), PRICE);
    expect(await profitOf(day)).toMatchObject({
      refunds: 70_000 + PRICE,
      returnedCost: COST,
      gross: partly.gross - PRICE,
    });
  });

  it('uses the cost of the order, not what the product costs now', async () => {
    const day = '2019-03-05';
    const { id } = await order(day);
    await deliver(id);
    await shop.prisma.product.update({
      where: { id: shirt },
      data: { cost: 90_000 },
    });
    await sendBack(day, id, [0]);
    expect(await profitOf(day)).toMatchObject({ returnedCost: COST });
    await shop.prisma.product.update({
      where: { id: shirt },
      data: { cost: COST },
    });
  });

  it('splits the refund of a discounted order by what was paid for each item', async () => {
    const day = '2019-03-10';
    const { id } = await order(day);
    await deliver(id);
    // ৳333 off a shirt of ৳1,000 and a polo of ৳499.
    const delivery = (
      await shop.prisma.order.findUniqueOrThrow({
        where: { id },
      })
    ).deliveryFee;
    await shop.prisma.orderLine.updateMany({
      where: { orderId: id, productId: polo },
      data: { unitPrice: 49_900 },
    });
    await shop.prisma.order.update({
      where: { id },
      data: {
        subtotal: 149_900,
        discount: 33_300,
        total: 116_600 + delivery,
      },
    });
    const entry = await sendBack(day, id, [0, 1]);
    expect(entry.refundable.amount).toBe(116_600);
    await refund(day, entry, 116_600);
    const after = await profitOf(day);
    // What is left is the delivery fee.
    expect(after).toMatchObject({ refunds: 116_600, gross: delivery });
    // 1,166 × 1000/1499 = 777.85…, and the last one takes the rest.
    expect(after.ofProduct(shirt)).toMatchObject({ refunds: 77_700 });
    expect(after.ofProduct(polo)).toMatchObject({ refunds: 38_900 });
  });

  it.each([
    { what: 'damaged', day: '2019-03-15', restock: false, back: 0 },
    { what: 'fine', day: '2019-03-16', restock: true, back: COST },
  ])(
    'counts the new item of an exchange, and the old one when it is $what',
    async ({ day, restock, back }) => {
      const { id } = await order(day);
      await deliver(id);
      const before = await profitOf(day);
      const entry = await sendBack(day, id, [0], {
        restock,
        newSkuId: `${shirt}-white-L`,
      });
      const { exchangeOrderId } = await done(
        'post',
        `/admin/returns/${entry.id}/exchange`,
        { version: entry.version },
      );
      await shop.prisma.order.update({
        where: { id: exchangeOrderId },
        data: { placedAt: noon(day) },
      });
      expect(await profitOf(day)).toMatchObject({
        sales: before.sales,
        refunds: 0,
        cost: 3 * COST,
        returnedCost: back,
        gross: before.gross - COST + back,
      });
    },
  );

  it('leaves out the advance of an order that was cancelled', async () => {
    const day = '2019-03-20';
    const { id, number, version } = await order(day);
    await done('post', `/admin/orders/${id}/payments`, {
      method: 'cash',
      amount: 50_000,
      reference: null,
      note: null,
      version,
    });
    await shop.move(owner, id, 'cancelled');
    const { items } = await done('get', `/admin/returns?q=${number}`);
    await refund(day, await done('get', `/admin/returns/${items[0].id}`));
    expect(await profitOf(day)).toMatchObject({
      sales: 0,
      refunds: 0,
      cost: 0,
      returnedCost: 0,
      gross: 0,
    });
    // The report of the sales shows all money that was sent back.
    const { totals } = await done(
      'get',
      `/admin/reports/sales-by-day?from=${day}&to=${day}`,
    );
    expect(totals).toMatchObject({ sales: 0, refunds: 50_000 });
  });

  it('counts a refund in the month it was paid, and leaves the month of the order alone', async () => {
    const { id } = await order('2019-04-20');
    await deliver(id);
    const april = await profitOf('2019-04-01', '2019-04-30');
    const entry = await sendBack('2019-05-02', id, [0]);
    await refund('2019-05-03', entry, PRICE);
    const { ofProduct: _a, ...unchanged } = april;
    expect(await profitOf('2019-04-01', '2019-04-30')).toMatchObject(unchanged);
    const may = await profitOf('2019-05-01', '2019-05-31');
    expect(may).toMatchObject({
      sales: 0,
      refunds: PRICE,
      cost: 0,
      returnedCost: COST,
      gross: COST - PRICE,
    });
    // It sold nothing in May, but it has a row.
    expect(may.ofProduct(shirt)).toMatchObject({
      label: expect.stringContaining(shop.run),
      items: 0,
      sales: 0,
      profit: COST - PRICE,
    });
    expect(may.ofProduct(polo)).toBeUndefined();
    // Each on its own day: the item came before the money went.
    expect(await profitOf('2019-05-02')).toMatchObject({ gross: COST });
    expect(await profitOf('2019-05-03')).toMatchObject({ gross: -PRICE });
  });
});

/** Midday in Bangladesh. */
const noon = (day: string) => new Date(`${day}T06:00:00Z`);
