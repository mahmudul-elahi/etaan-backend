import { randomUUID } from 'node:crypto';
import { UnfinishedService } from '@src/modules/checkout/unfinished.service.js';
import { UpkeepService } from '@src/modules/upkeep/upkeep.service.js';
import {
  PRICE,
  startConsole,
  type StaffConsole,
} from '../helpers/staff-console.js';

type Call = Awaited<ReturnType<StaffConsole['signIn']>>['call'];

const HOUR = 3_600_000;

/** Payments, invoices, couriers, payouts, returns and checkouts nobody finished. */
describe('Money (e2e)', () => {
  let shop: StaffConsole;
  let admin: Call;
  let manager: Call;
  let productId: string;
  let sku: string;

  beforeAll(async () => {
    shop = await startConsole();
    admin = (await shop.signIn('admin')).call;
    manager = (await shop.signIn('orderManager')).call;
    productId = await shop.addProduct(100);
    sku = `${productId}-white-M`;
  });
  afterAll(() => shop.close());

  const order = (qty = 1, extra: object = {}) =>
    shop.order(admin, [{ skuId: sku, qty }], extra);
  const stockOf = async (size = 'M') =>
    (
      await shop.prisma.productSku.findFirstOrThrow({
        where: { productId, size },
      })
    ).qty;
  const delivered = async (qty = 1, extra: object = {}) => {
    const { id } = await order(qty, extra);
    return shop.move(admin, id, 'packed', 'shipped', 'delivered');
  };
  const pay = (call: Call, of: any, amount: number, extra: object = {}) =>
    call('post', `/admin/orders/${of.id}/payments`, {
      method: 'bkash',
      amount,
      reference: 'TRX1',
      note: null,
      version: of.version,
      ...extra,
    });

  describe('payments', () => {
    it('writes money down, never too much, and takes it back with a second entry', async () => {
      const made = await order();
      const total = made.pricing.total.amount;
      expect((await pay(manager, made, total, { reference: '' })).status).toBe(
        422,
      );
      expect(await pay(manager, made, total + 100)).toMatchObject({
        status: 422,
        error: { code: 'TOO_MUCH' },
      });
      const paid = await pay(manager, made, total);
      expect(paid.data).toMatchObject({
        status: { money: 'prepaid' },
        toCollect: { amount: 0 },
        billing: { paid: { amount: total } },
      });
      const [payment] = paid.data.billing.payments;
      const path = `/admin/orders/${made.id}/payments/${payment.id}/reverse`;
      const body = { reason: 'Wrong order', version: paid.data.version };
      expect((await manager('post', path, body)).status).toBe(403);
      const back = await admin('post', path, body);
      expect(back.data).toMatchObject({
        status: { money: 'due' },
        toCollect: { amount: total },
        billing: {
          paid: { amount: 0 },
          payments: [{ direction: 'out', reversalOf: payment.id }, {}],
        },
      });
      expect(
        await admin('post', path, { ...body, version: back.data.version }),
      ).toMatchObject({ error: { code: 'ALREADY_REVERSED' } });
    });

    it('settles a prepaid parcel at the door, and gives an advance back after a cancel', async () => {
      const first = await order();
      await pay(admin, first, first.pricing.total.amount);
      const done = await shop.move(
        admin,
        first.id,
        'packed',
        'shipped',
        'delivered',
      );
      expect(done.status.money).toBe('settled');

      const second = await order();
      await pay(admin, second, 50_000);
      const { data: before } = await admin('get', '/admin/billing/summary');
      await shop.move(admin, second.id, 'cancelled');
      const { data: after } = await admin('get', '/admin/billing/summary');
      expect(after.refundsDue.amount - before.refundsDue.amount).toBe(50_000);
      const { data } = await admin(
        'get',
        `/admin/returns?q=${second.number}&status=refunding`,
      );
      expect(data.items).toHaveLength(1);
      const { data: entry } = await admin(
        'get',
        `/admin/returns/${data.items[0].id}`,
      );
      expect(entry).toMatchObject({
        lines: [],
        refundable: { amount: 50_000 },
        refund: {
          status: 'requested',
          method: 'bkash',
          amount: { amount: 50_000 },
        },
      });
    });

    it('numbers invoices one after the other, also at the same time', async () => {
      const waiting = [];
      for (let n = 0; n < 4; n += 1)
        waiting.push(await order(1, { confirmed: false }));
      await Promise.all(
        waiting.map(({ id, version }) =>
          admin('post', `/admin/orders/${id}/status`, {
            to: 'confirmed',
            version,
          }),
        ),
      );
      const rows = await shop.prisma.order.findMany({
        where: { id: { in: waiting.map(({ id }) => id) } },
      });
      const numbers = rows
        .map(({ invoiceNumber }) => Number(invoiceNumber?.slice(-5)))
        .sort((a, b) => a - b);
      expect(new Set(numbers).size).toBe(4);
      const { data } = await admin(
        'get',
        `/admin/invoices?q=${rows[0]!.invoiceNumber}`,
      );
      expect(data.items).toMatchObject([{ order: { id: rows[0]!.id } }]);
    });
  });

  describe('couriers and payouts', () => {
    it('settles every parcel of a payout once, and has a difference explained', async () => {
      const body = {
        name: `Courier ${shop.run}`,
        phone: '',
        trackingLink: 'https://track.test/{number}',
        fees: { inside_dhaka: 6_000, outside_dhaka: 12_000 },
        active: true,
      };
      const { data: courier, status } = await admin(
        'post',
        '/admin/couriers',
        body,
      );
      expect(status).toBe(201);
      expect((await admin('post', '/admin/couriers', body)).error?.code).toBe(
        'NAME_TAKEN',
      );
      const parcels: any[] = [];
      for (let n = 0; n < 2; n += 1) {
        const { id } = await order();
        const packed = await shop.move(admin, id, 'packed');
        const shipped = await admin('post', `/admin/orders/${id}/status`, {
          to: 'shipped',
          version: packed.version,
          courier: { courier: courier.id, trackingNumber: `N ${n}` },
        });
        expect(shipped.data.courier).toMatchObject({
          name: body.name,
          url: `https://track.test/N%20${n}`,
        });
        parcels.push(shipped.data);
      }
      const { data: way } = await manager(
        'get',
        `/admin/parcels?courier=${courier.id}`,
      );
      expect(way.items).toMatchObject([
        { state: 'on_the_way', days: 0 },
        { toCollect: { amount: parcels[0].pricing.total.amount } },
      ]);
      const orderIds = parcels.map(({ id }) => id);
      const payout = {
        courier: courier.id,
        paidAt: '2026-01-02',
        reference: `R ${shop.run}`,
        orderIds,
        note: '',
      };
      // Not delivered yet.
      expect(
        (await admin('post', '/admin/payouts', { ...payout, received: 100 }))
          .status,
      ).toBe(422);
      for (const id of orderIds) await shop.move(admin, id, 'delivered');
      const { data: open } = await admin(
        'get',
        `/admin/payouts/open-parcels?courier=${courier.id}`,
      );
      expect(open.items).toHaveLength(2);
      const expected = open.items.reduce(
        (sum: number, { cash, fee }: any) => sum + cash.amount - fee.amount,
        0,
      );
      expect(open.items[0].fee.amount).toBe(6_000);
      const made = await admin('post', '/admin/payouts', {
        ...payout,
        received: expected - 5_000,
      });
      expect(made).toMatchObject({
        status: 201,
        data: { status: 'short', expected: { amount: expected } },
      });
      expect(made.data.parcels).toHaveLength(2);
      const { data: settled } = await admin(
        'get',
        `/admin/orders/${orderIds[0]}`,
      );
      expect(settled.status.money).toBe('settled');
      expect(settled.billing.payments).toMatchObject([{ method: 'courier' }]);
      expect(
        await admin('post', '/admin/payouts', { ...payout, received: 100 }),
      ).toMatchObject({ status: 409, error: { code: 'ALREADY_PAID' } });
      const path = `/admin/payouts/${made.data.id}/explain`;
      const reason = { reason: 'A lost parcel', version: 1 };
      expect((await admin('post', path, reason)).data.status).toBe('explained');
      expect(
        (await admin('post', path, { ...reason, version: 2 })).status,
      ).toBe(409);
      // What a payout wrote is taken back nowhere else.
      expect(
        await admin(
          'post',
          `/admin/orders/${orderIds[0]}/payments/${settled.billing.payments[0].id}/reverse`,
          { reason: 'x', version: settled.version },
        ),
      ).toMatchObject({ status: 409, error: { code: 'NOT_REVERSIBLE' } });
      const { data: removal } = await admin(
        'post',
        '/admin/items/couriers/delete',
        { ids: [courier.id] },
      );
      expect(removal.failed[0]).toMatchObject({ code: 'IN_USE' });
      expect(removal.failed[0].uses).toHaveLength(3);
      await shop.prisma.payoutParcel.deleteMany({
        where: { orderId: { in: orderIds } },
      });
      await shop.prisma.order.deleteMany({ where: { id: { in: orderIds } } });
      await shop.prisma.payout.deleteMany({ where: { courierId: courier.id } });
      await shop.prisma.courier.delete({ where: { id: courier.id } });
    });
  });

  describe('returns', () => {
    const open = (of: any, extra: object = {}, line: object = {}) =>
      manager('post', '/admin/returns', {
        orderId: of.id,
        kind: 'return',
        note: '',
        lines: [{ lineId: of.lines[0].id, qty: 1, reason: 'size', ...line }],
        ...extra,
      });

    it('takes a piece back once and pays what it cost, after approval', async () => {
      const sold = await delivered(3);
      const entry = await open(sold, {}, { qty: 2 });
      expect(entry).toMatchObject({
        status: 201,
        data: {
          status: 'open',
          itemCount: 2,
          refundable: { amount: 2 * PRICE },
        },
      });
      const { data: rest } = await manager(
        'get',
        `/admin/orders/${sold.id}/returnable`,
      );
      expect(rest.lines).toMatchObject([{ qty: 1, exchangeOnly: false }]);
      expect((await open(sold, {}, { qty: 2 })).error?.code).toBe(
        'NOT_RETURNABLE',
      );
      const path = `/admin/returns/${entry.data.id}`;
      const before = await stockOf();
      const lineId = sold.lines[0].id;
      const back = await manager('post', `${path}/receive`, {
        lines: [{ lineId, restock: true }],
        version: 1,
      });
      expect(back.data).toMatchObject({
        status: 'received',
        lines: [{ restocked: true }],
      });
      expect(await stockOf()).toBe(before + 2);
      expect(
        (
          await manager('post', `${path}/receive`, {
            lines: [{ lineId, restock: true }],
            version: 2,
          })
        ).error?.code,
      ).toBe('INVALID_TRANSITION');
      const refund = {
        amount: 2 * PRICE,
        method: 'bkash',
        number: '+8801711111111',
        version: 2,
      };
      expect(
        await manager('post', `${path}/refund`, {
          ...refund,
          amount: 2 * PRICE + 100,
        }),
      ).toMatchObject({ status: 409, error: { code: 'REFUND_TOO_HIGH' } });
      await manager('post', `${path}/refund`, refund);
      const paid = (version: number) =>
        manager('post', `${path}/refund/paid`, { reference: 'B1', version });
      expect((await paid(3)).error?.code).toBe('INVALID_TRANSITION');
      const decision = { approve: true, reason: '', version: 3 };
      expect(
        (await manager('post', `${path}/refund/decision`, decision)).status,
      ).toBe(403);
      await admin('post', `${path}/refund/decision`, decision);
      expect((await paid(4)).data).toMatchObject({
        status: 'done',
        refund: { status: 'paid', reference: 'B1' },
        refundable: { amount: 0 },
      });
      // The courier still owes the whole parcel, whatever went back since.
      const { data: after } = await admin('get', `/admin/orders/${sold.id}`);
      expect(after.status.money).toBe('collected');
      expect(after.billing.paid.amount).toBe(0);
      const { data: parcels } = await admin(
        'get',
        '/admin/payouts/open-parcels?courier=pathao',
      );
      expect(
        parcels.items.find((parcel: any) => parcel.orderId === sold.id)?.cash
          .amount,
      ).toBe(sold.pricing.total.amount);
      const log = await shop.prisma.auditEntry.findMany({
        where: { entityId: entry.data.id },
      });
      expect(JSON.stringify(log)).not.toContain('1711111111');
    });

    it('pays back what was paid after the discount, down to whole taka', async () => {
      const lines = [{ skuId: sku, qty: 3 }];
      const discount = { kind: 'percent', value: 7, reason: 'Friend' };
      const { data: quote } = await admin('post', '/admin/orders/quote', {
        lines,
        districtCode: 'dhaka',
        discount: { kind: discount.kind, value: discount.value },
      });
      const { id } = await order(3, {
        discount,
        total: quote.pricing.total.amount,
      });
      const sold = await shop.move(admin, id, 'packed', 'shipped', 'delivered');
      expect(sold.pricing.discount.amount.amount).toBe(21_000);
      const { data } = await open(sold);
      expect(data.refundable.amount).toBe(93_000);
    });

    it('sends another size for nothing, but nothing dearer', async () => {
      const sold = await delivered();
      const dearer = await shop.addProduct(5, { price: PRICE * 2 });
      const exchange = async (newSkuId: string) => {
        const { data } = await open(sold, { kind: 'exchange' }, { newSkuId });
        await manager('post', `/admin/returns/${data.id}/receive`, {
          lines: [{ lineId: sold.lines[0].id, restock: false }],
          version: 1,
        });
        return {
          id: data.id as string,
          sent: await manager('post', `/admin/returns/${data.id}/exchange`, {
            version: 2,
          }),
        };
      };
      const refused = await exchange(`${dearer}-white-M`);
      expect(refused.sent.error?.code).toBe('PRICE_DIFFERS');
      await shop.prisma.returnCase.delete({ where: { id: refused.id } });

      const before = await stockOf('L');
      const { sent } = await exchange(`${productId}-white-L`);
      expect(sent.data.status).toBe('done');
      const { data: made } = await admin(
        'get',
        `/admin/orders/${sent.data.exchangeOrderId}`,
      );
      expect(made).toMatchObject({
        pricing: { total: { amount: 0 }, delivery: { amount: 0 } },
        toCollect: { amount: 0 },
        discountReason: `Exchange for ${sold.number}`,
        lines: [{ size: { code: 'L' } }],
      });
      expect(await stockOf('L')).toBe(before - 1);
    });

    it('refuses what was on sale or came too long ago', async () => {
      const sold = await delivered();
      await shop.prisma.orderLine.updateMany({
        where: { orderId: sold.id },
        data: { onSale: true },
      });
      expect((await open(sold)).error?.code).toBe('NOT_RETURNABLE');
      const old = await delivered();
      await shop.prisma.order.update({
        where: { id: old.id },
        data: { deliveredAt: new Date(Date.now() - 8 * 24 * HOUR) },
      });
      expect((await open(old)).error?.code).toBe('NOT_RETURNABLE');
    });
  });

  describe('unfinished checkouts', () => {
    const addCheckout = async (phone: string, startedAt: Date) => {
      const { id } = await shop.prisma.checkout.create({
        data: {
          id: `chk_${randomUUID().replaceAll('-', '')}`,
          sessionHash: randomUUID(),
          phone,
          address: shop.addressOf(phone),
          fee: 6_000,
          holdStartedAt: startedAt,
          heldUntil: startedAt,
          lines: {
            create: {
              position: 0,
              productId,
              colour: 'white',
              size: 'M',
              qty: 2,
              price: PRICE,
            },
          },
        },
      });
      return id;
    };

    it('tells staff once, and drops people from the list after a week', async () => {
      const [phone, fresh] = [shop.newPhone(), shop.newPhone()];
      const id = await addCheckout(phone, new Date(Date.now() - 2 * HOUR));
      const early = await addCheckout(fresh, new Date());
      const unfinished = shop.app.get(UnfinishedService, { strict: false });
      await unfinished.tellStaff();
      await unfinished.tellStaff();
      expect(
        await shop.prisma.notification.findMany({
          where: { targetId: { in: [id, early] } },
        }),
      ).toMatchObject([{ kind: 'unfinished', label: '৳2,060' }]);
      const { data } = await manager(
        'get',
        `/admin/unfinished-checkouts?q=${phone.slice(-9)}`,
      );
      expect(data.items).toMatchObject([
        {
          id,
          address: { phone },
          result: 'open',
          total: { amount: 2 * PRICE + 6_000 },
          lines: [{ skuId: sku, qty: 2 }],
        },
      ]);
      const path = `/admin/unfinished-checkouts/${id}/result`;
      const called = { result: 'no_answer', version: 1 };
      expect((await manager('post', path, called)).data).toMatchObject({
        result: 'no_answer',
        version: 2,
      });
      expect((await manager('post', path, called)).status).toBe(409);
      // They ordered by phone after all.
      await order(1, { phone });
      expect(
        (await manager('get', `/admin/unfinished-checkouts/${id}`)).data.result,
      ).toBe('ordered');

      await shop.prisma.checkout.update({
        where: { id },
        data: { holdStartedAt: new Date(Date.now() - 8 * 24 * HOUR) },
      });
      await shop.app.get(UpkeepService, { strict: false }).removeOldBags();
      expect(await shop.prisma.checkout.count({ where: { id } })).toBe(0);
      expect(await shop.prisma.checkout.count({ where: { id: early } })).toBe(
        1,
      );
      await shop.prisma.checkout.delete({ where: { id: early } });
      await shop.prisma.notification.deleteMany({ where: { targetId: id } });
    });
  });
});
