import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service.js';
import { listOf, rowsOf } from '../../core/store-api/list-query.js';
import { newId } from '../../core/store-api/new-id.js';
import {
  badChoice,
  conflict,
  notFound,
  versionConflict,
} from '../../core/store-api/store-error.js';
import type { Prisma, ReturnCase } from '../../generated/prisma/client.js';
import { recordPayment } from '../billing/payments.js';
import { CatalogStore } from '../catalog/catalog.store.js';
import { money } from '../catalog/product-facts.js';
import { ShopSettingsService } from '../content/shop-settings.service.js';
import { isListChoice } from '../lists/list-tables.js';
import { notify } from '../notifications/notify.js';
import { lockOrder, matches } from '../orders/admin-orders.service.js';
import { deliveryTo } from '../orders/delivery.js';
import { assertAvailable, deskLines } from '../orders/order-lines.js';
import { addressOf, toOrderLine } from '../orders/order-views.js';
import { OrdersService } from '../orders/orders.service.js';
import { subtotalOf } from '../promotions/discount-rules.js';
import {
  AuditService,
  type Actor,
  type AuditRecord,
} from '../staff/audit.service.js';
import type { SignedInStaff } from '../staff/staff.guard.js';
import { moveStock } from '../stock/stock-moves.js';
import { freeReturnNumber } from './refund-cases.js';
import {
  refundableOf,
  returnableLines,
  returnUntil,
  type OrderForReturn,
} from './return-rules.js';
import type {
  Decision,
  Receive,
  RefundInput,
  RefundPaid,
  ReturnCancel,
  ReturnCreate,
  ReturnList,
} from './return.schemas.js';

type Tx = Prisma.TransactionClient;

const EXCHANGE_TAG = 'exchange';

const forRules = {
  lines: { orderBy: { position: 'asc' } },
  returns: { include: { lines: true } },
  discountInfo: { select: { excludeSaleItems: true } },
} satisfies Prisma.OrderInclude;

const caseRows = {
  lines: { orderBy: { position: 'asc' }, include: { orderLine: true } },
  order: { include: forRules },
} satisfies Prisma.ReturnCaseInclude;
type FullCase = Prisma.ReturnCaseGetPayload<{ include: typeof caseRows }>;

const rowParts = {
  lines: { select: { qty: true } },
  order: { select: { number: true, name: true, phone: true } },
} satisfies Prisma.ReturnCaseInclude;
type CaseRow = Prisma.ReturnCaseGetPayload<{ include: typeof rowParts }>;

const toRow = (entry: CaseRow | FullCase) => ({
  id: entry.id,
  number: entry.number,
  orderId: entry.orderId,
  orderNumber: entry.order.number,
  kind: entry.kind,
  status: entry.status,
  createdAt: entry.createdAt.toISOString(),
  customer: { name: entry.order.name, phone: entry.order.phone },
  itemCount: entry.lines.reduce((sum, { qty }) => sum + qty, 0),
});

const toReturn = (entry: FullCase) => ({
  ...toRow(entry),
  version: entry.version,
  note: entry.note,
  lines: entry.lines.map((line) => {
    const { product, colour, size, unitPrice } = toOrderLine(line.orderLine);
    return {
      lineId: line.orderLineId,
      product,
      colour,
      size,
      qty: line.qty,
      unitPrice,
      reason: line.reason,
      restocked: line.restocked,
      ...(line.newSkuId !== null && { newSkuId: line.newSkuId }),
    };
  }),
  refundable: money(refundableOf(entry.order, entry)),
  refund:
    entry.refundStatus && entry.refundMethod
      ? {
          amount: money(entry.refundAmount ?? 0),
          method: entry.refundMethod,
          number: entry.refundNumber,
          status: entry.refundStatus,
          requestedBy: entry.refundRequestedBy,
          decidedBy: entry.refundDecidedBy,
          reference: entry.refundReference,
          paidAt: entry.refundPaidAt?.toISOString() ?? null,
        }
      : null,
  exchangeOrderId: entry.exchangeOrderId,
});

const asEntity = ({ id, number }: Pick<ReturnCase, 'id' | 'number'>) => ({
  type: 'return',
  id,
  label: `Return ${number}`,
});
const invalidStep = () =>
  conflict('INVALID_TRANSITION', 'This step is not possible now.');
const notReturnable = (message: string) => conflict('NOT_RETURNABLE', message);

/** What customers send back, what they get instead, and the money staff sent them by hand. */
@Injectable()
export class ReturnsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogStore,
    private readonly settings: ShopSettingsService,
    private readonly orders: OrdersService,
    private readonly audit: AuditService,
  ) {}

  async list({ q, status, sort, ...page }: ReturnList) {
    const where: Prisma.ReturnCaseWhereInput = {
      status,
      ...(q && {
        OR: [
          { number: { contains: q.toUpperCase() } },
          { order: { OR: matches(q) } },
        ],
      }),
    };
    const order = sort === 'created' ? 'asc' : 'desc';
    const [cases, total] = await Promise.all([
      this.prisma.returnCase.findMany({
        where,
        include: rowParts,
        orderBy: [{ createdAt: order }, { id: order }],
        ...rowsOf(page),
      }),
      this.prisma.returnCase.count({ where }),
    ]);
    return listOf(cases.map(toRow), total, page);
  }

  async one(id: string) {
    const entry = await this.prisma.returnCase.findUnique({
      where: { id },
      include: caseRows,
    });
    if (!entry) throw returnNotFound();
    return toReturn(entry);
  }

  async returnable(orderId: string) {
    const order = await findOrder(this.prisma, orderId);
    const until = returnUntil(order);
    return {
      until: until?.toISOString() ?? null,
      lines: until ? returnableLines(order) : [],
    };
  }

  async create({ orderId, kind, note, lines }: ReturnCreate, actor: Actor) {
    // An exchange names what the shop has; whether there are enough is checked when it is sent.
    const { skus } = await this.catalog.read();
    if (lines.some(({ newSkuId }) => newSkuId && !skus.has(newSkuId)))
      throw badChoice('lines');
    const id = await this.prisma.$transaction(async (tx) => {
      await lockOrder(tx, orderId);
      const order = await findOrder(tx, orderId);
      const until = returnUntil(order);
      if (!until) throw notReturnable('Only delivered orders can come back.');
      if (until < new Date())
        throw notReturnable('It was delivered too long ago.');
      const free = returnableLines(order);
      for (const { lineId, qty, reason } of lines) {
        const line = free.find((entry) => entry.lineId === lineId);
        if (!line) throw badChoice('lines');
        if (qty > line.qty)
          throw notReturnable('There are not that many left to return.');
        if (kind === 'return' && line.exchangeOnly)
          throw notReturnable('Items on sale can only be exchanged.');
        if (!(await isListChoice(tx, 'return-reasons', reason)))
          throw badChoice('lines');
      }
      const entry = await tx.returnCase.create({
        data: {
          id: newId('rtn'),
          number: await freeReturnNumber(tx),
          orderId,
          kind,
          note,
          lines: {
            create: lines.map(({ lineId, ...line }, position) => ({
              position,
              orderLineId: lineId,
              ...line,
            })),
          },
        },
      });
      await this.audit.write(tx, actor, {
        action: 'created',
        entity: asEntity(entry),
        changes: [
          { field: 'order', before: null, after: order.number },
          { field: 'kind', before: null, after: kind },
        ],
      });
      return entry.id;
    });
    return this.one(id);
  }

  /** The parcel is back. Only the pieces staff tick go on the shelf, and only now. */
  async receive(id: string, { lines, version }: Receive, actor: Actor) {
    await this.catalog.exclusive(async (tx) => {
      const { entry, order } = await lockCase(tx, id, version);
      if (entry.status !== 'open') throw invalidStep();
      const restock = new Map(lines.map((line) => [line.lineId, line.restock]));
      if (
        restock.size !== entry.lines.length ||
        entry.lines.some(({ orderLineId }) => !restock.has(orderLineId))
      )
        throw badChoice('lines');
      const back = entry.lines.filter(({ orderLineId }) =>
        restock.get(orderLineId),
      );
      for (const { position, orderLineId } of entry.lines)
        await tx.returnLine.update({
          where: { returnId_position: { returnId: id, position } },
          data: { restocked: restock.get(orderLineId)! },
        });
      await moveStock(
        tx,
        back.map(({ orderLine, qty }) => ({ ...orderLine, change: qty })),
        {
          reason: 'return',
          by: actor.staff.name,
          order,
          note: entry.number,
        },
      );
      if (back.length > 0) await this.catalog.markChanged(tx);
      await this.save(tx, actor, entry, { status: 'received' }, [
        {
          field: 'restocked',
          before: null,
          after: String(back.reduce((sum, { qty }) => sum + qty, 0)),
        },
      ]);
    });
    return this.one(id);
  }

  async cancel(id: string, { reason, version }: ReturnCancel, actor: Actor) {
    await this.prisma.$transaction(async (tx) => {
      const { entry } = await lockCase(tx, id, version);
      if (entry.status !== 'open') throw invalidStep();
      await this.save(tx, actor, entry, {
        status: 'cancelled',
        cancelReason: reason,
      });
    });
    return this.one(id);
  }

  /** Asks for a refund. Whoever may approve hears of it. */
  async refund(
    id: string,
    { amount, method, number, version }: RefundInput,
    actor: Actor,
  ) {
    await this.prisma.$transaction(async (tx) => {
      const { entry, order } = await lockCase(tx, id, version);
      if (entry.status !== 'received') throw invalidStep();
      const refundable = refundableOf(order, entry);
      if (amount > refundable)
        throw conflict('REFUND_TOO_HIGH', 'More than was paid for it.', {
          refundable: money(refundable),
        });
      await this.save(
        tx,
        actor,
        entry,
        {
          status: 'refunding',
          refundStatus: 'requested',
          refundAmount: amount,
          refundMethod: method,
          refundNumber: method === 'cash' ? null : number,
          refundRequestedBy: actor.staff.name,
          refundDecidedBy: null,
          refundReference: null,
          refundPaidAt: null,
        },
        // Never the number the money goes to.
        [
          { field: 'amount', before: null, after: String(amount) },
          { field: 'method', before: null, after: method },
        ],
      );
      await notify(tx, { kind: 'refund', targetId: id, label: entry.number });
    });
    return this.one(id);
  }

  async decide(
    id: string,
    { approve, reason, version }: Decision,
    actor: Actor,
  ) {
    await this.prisma.$transaction(async (tx) => {
      const { entry } = await lockCase(tx, id, version);
      if (entry.status !== 'refunding' || entry.refundStatus !== 'requested')
        throw invalidStep();
      await tx.returnCase.update({
        where: { id },
        data: {
          status: approve ? 'refunding' : 'received',
          refundStatus: approve ? 'approved' : 'rejected',
          refundDecidedBy: actor.staff.name,
          version: { increment: 1 },
        },
      });
      await this.audit.write(tx, actor, {
        action: approve ? 'approved' : 'rejected',
        entity: asEntity(entry),
        changes: [
          {
            field: 'amount',
            before: null,
            after: String(entry.refundAmount ?? 0),
          },
          ...(reason ? [{ field: 'reason', before: null, after: reason }] : []),
        ],
      });
    });
    return this.one(id);
  }

  /** Staff sent the money by hand and write it down. */
  async paid(id: string, { reference, version }: RefundPaid, actor: Actor) {
    await this.prisma.$transaction(async (tx) => {
      const { entry, order } = await lockCase(tx, id, version);
      if (entry.status !== 'refunding' || entry.refundStatus !== 'approved')
        throw invalidStep();
      const { refundAmount: amount, refundMethod: method } = entry;
      if (!amount || !method) throw invalidStep();
      // Somebody can only look up what was sent with bKash or Nagad by its number.
      if (method !== 'cash' && !reference) throw badChoice('reference');
      const { lines: _l, returns: _r, discountInfo: _d, ...row } = order;
      await recordPayment(tx, row, {
        direction: 'out',
        method,
        amount,
        reference: reference || null,
        by: actor.staff.name,
        returnId: id,
      });
      await this.save(
        tx,
        actor,
        entry,
        {
          status: 'done',
          refundStatus: 'paid',
          refundReference: reference || null,
          refundPaidAt: new Date(),
        },
        [{ field: 'amount', before: null, after: String(amount) }],
      );
    });
    return this.one(id);
  }

  /** What they get instead, as a new order that costs nothing. Only for the same price. */
  async exchange(id: string, version: number, staff: SignedInStaff) {
    const delivery = await this.settings.get('delivery');
    await this.catalog.exclusive(async (tx, catalog) => {
      const { entry, order } = await lockCase(tx, id, version);
      if (entry.status !== 'received' || entry.kind !== 'exchange')
        throw invalidStep();
      const now = new Date();
      const wanted = new Map<string, { skuId: string; qty: number }>();
      for (const { newSkuId, qty } of entry.lines) {
        const skuId = newSkuId ?? '';
        if (!catalog.skus.has(skuId))
          throw conflict(
            'OUT_OF_STOCK',
            'The shop has no such item any more.',
            {
              skuIds: [skuId],
            },
          );
        wanted.set(skuId, {
          skuId,
          qty: qty + (wanted.get(skuId)?.qty ?? 0),
        });
      }
      const lines = await deskLines(tx, catalog, [...wanted.values()], [], now);
      assertAvailable(lines);
      // Another size of the same product is the same price, whatever a sale did to it since.
      const differs = entry.lines.some(({ newSkuId, orderLine }) => {
        const line = lines.find(({ skuId }) => skuId === newSkuId);
        return (
          line?.productId !== orderLine.productId &&
          line?.price !== orderLine.unitPrice
        );
      });
      if (differs)
        throw conflict('PRICE_DIFFERS', 'The new item has another price.');
      const sold = lines.map((line) => ({ ...line, sku: line.sku! }));
      const subtotal = subtotalOf(sold);
      const made = await this.orders.create(tx, catalog, {
        source: 'phone',
        by: staff.staff.name,
        userId: order.userId,
        sessionHash: order.sessionHash,
        address: addressOf(order) as Parameters<
          OrdersService['create']
        >[2]['address'],
        paymentMethod: order.paymentMethod,
        delivery: deliveryTo(delivery, order.districtCode),
        lines: sold,
        amounts: {
          subtotal,
          discount: subtotal,
          deliveryFee: 0,
          deliverySaved: 0,
          total: 0,
        },
        discount: { code: '', reason: `Exchange for ${order.number}` },
        tags: (await isListChoice(tx, 'order-tags', EXCHANGE_TAG))
          ? [EXCHANGE_TAG]
          : [],
      });
      await this.catalog.markChanged(tx);
      await this.save(
        tx,
        staff,
        entry,
        { status: 'done', exchangeOrderId: made.id },
        [{ field: 'exchangeOrder', before: null, after: made.number }],
      );
      await this.audit.write(tx, staff, {
        action: 'created',
        entity: {
          type: 'order',
          id: made.id,
          label: `Order ${made.number}`,
        },
      });
    });
    return this.one(id);
  }

  private async save(
    tx: Tx,
    actor: Actor,
    entry: ReturnCase,
    data: Prisma.ReturnCaseUncheckedUpdateInput,
    changes: NonNullable<AuditRecord['changes']> = [],
  ): Promise<void> {
    await tx.returnCase.update({
      where: { id: entry.id },
      data: { ...data, version: { increment: 1 } },
    });
    await this.audit.write(tx, actor, {
      action: 'changedStatus',
      entity: asEntity(entry),
      changes: [
        {
          field: 'status',
          before: entry.status,
          after: data.status as string,
        },
        ...changes,
      ],
    });
  }
}

const returnNotFound = () => notFound('This return does not exist.');

async function findOrder(db: Tx, id: string): Promise<OrderForReturn> {
  const order = await db.order.findUnique({ where: { id }, include: forRules });
  if (!order) throw notFound('This order does not exist.');
  return order;
}

/** The order first, as everywhere: two cases of one order never count the same money. */
async function lockCase(
  tx: Tx,
  id: string,
  version: number,
): Promise<{ entry: FullCase; order: OrderForReturn }> {
  const found = await tx.returnCase.findUnique({
    where: { id },
    select: { orderId: true },
  });
  if (!found) throw returnNotFound();
  await lockOrder(tx, found.orderId);
  const entry = await tx.returnCase.findUniqueOrThrow({
    where: { id },
    include: caseRows,
  });
  if (entry.version !== version) throw versionConflict('return');
  return { entry, order: entry.order };
}
