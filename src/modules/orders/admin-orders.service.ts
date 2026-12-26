import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service.js';
import { newId } from '../../core/store-api/new-id.js';
import {
  badChoice,
  conflict,
  forbidden,
  notFound,
  StoreError,
  versionConflict,
} from '../../core/store-api/store-error.js';
import { listOf, rowsOf, within } from '../../core/store-api/list-query.js';
import type { Order, Prisma } from '../../generated/prisma/client.js';
import type { DeliveryStatus } from '../../generated/prisma/enums.js';
import { recordPayment } from '../billing/payments.js';
import { invoiceFor } from '../billing/invoices.js';
import { CatalogStore } from '../catalog/catalog.store.js';
import type { Settings } from '../content/content.schemas.js';
import { ShopSettingsService } from '../content/shop-settings.service.js';
import { customerFor, refusedParcels } from '../customers/customer-records.js';
import { openAdvanceRefund } from '../returns/refund-cases.js';
import { AuditService, type AuditRecord } from '../staff/audit.service.js';
import { assertMay, type SignedInStaff } from '../staff/staff.guard.js';
import { moveStock } from '../stock/stock-moves.js';
import { deliveryFee, deliveryTo } from './delivery.js';
import { OrderMessagesService } from './order-messages.service.js';
import { moneyOf, stillOpen } from './order-money.js';
import {
  bringsStockBack,
  canMove,
  isWithShop,
  permissionFor,
} from './order-moves.js';
import {
  addressOf,
  adminOrderRows,
  adminRows,
  toAdminOrder,
  toAdminRow,
  trackingUrlOf,
} from './order-views.js';
import {
  AMOUNTS,
  type AdminOrderList,
  type Contact,
  type Move,
  type Note,
  type OrderBulk,
  type OrderFilters,
} from './order.schemas.js';

type Tx = Prisma.TransactionClient;

export const orderEntity = ({
  id,
  number,
}: Pick<Order, 'id' | 'number'>): AuditRecord['entity'] => ({
  type: 'order',
  id,
  label: `Order ${number}`,
});

export const NEWEST_FIRST = [
  { placedAt: 'desc' },
  { id: 'desc' },
] satisfies Prisma.OrderOrderByWithRelationInput[];

/** Staff promised to call by now, and nobody has confirmed the order yet. */
const callDue = (): Prisma.OrderWhereInput => ({
  status: 'placed',
  callAt: { lte: new Date() },
});

/** A step without the version staff saw, for many orders at once. */
export type Step = Move extends infer M
  ? M extends { version: number }
    ? Omit<M, 'version'> & { version?: number }
    : never
  : never;

/** What staff see of orders and do with them. Each change is in the audit log, or didn't happen. */
@Injectable()
export class AdminOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogStore,
    private readonly settings: ShopSettingsService,
    private readonly audit: AuditService,
    private readonly messages: OrderMessagesService,
  ) {}

  async list({ page, pageSize, ...filters }: AdminOrderList) {
    const where = whereOf(filters);
    const [orders, total, counts] = await Promise.all([
      this.prisma.order.findMany({
        where,
        include: adminRows,
        orderBy: NEWEST_FIRST,
        ...rowsOf({ page, pageSize }),
      }),
      this.prisma.order.count({ where }),
      this.counts(),
    ]);
    return {
      ...listOf(orders.map(toAdminRow), total, { page, pageSize }),
      counts,
    };
  }

  async newest(count: number) {
    const orders = await this.prisma.order.findMany({
      include: adminRows,
      orderBy: NEWEST_FIRST,
      take: count,
    });
    return orders.map(toAdminRow);
  }

  /** What waits to be done, over all orders. */
  async counts() {
    const [groups, toCall] = await Promise.all([
      this.prisma.order.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.order.count({ where: callDue() }),
    ]);
    const count = (status: DeliveryStatus) =>
      groups.find((group) => group.status === status)?._count._all ?? 0;
    return {
      toConfirm: count('placed'),
      toPack: count('confirmed'),
      toShip: count('packed'),
      onTheWay: count('shipped'),
      failed: count('delivery_failed'),
      toCall,
    };
  }

  async one(id: string, { staff }: SignedInStaff) {
    const order = await this.prisma.order.findUnique({
      where: { id },
      include: adminOrderRows,
    });
    if (!order) throw orderNotFound();
    const refused = order.customerId
      ? await refusedParcels(this.prisma, order.customerId)
      : 0;
    return toAdminOrder(order, staff.id, refused);
  }

  /** The next step of the parcel. A step that isn't allowed is refused, and logged too. */
  async move(id: string, step: Step, staff: SignedInStaff) {
    await this.take(id, step, staff);
    return this.one(id, staff);
  }

  /** The same step for up to 50 orders. Each on its own: one that fails doesn't stop the rest. */
  async bulk(body: OrderBulk, staff: SignedInStaff) {
    assertMay(
      staff,
      body.to === 'confirmed' ? 'orders.approve' : 'orders.edit',
    );
    const steps: { id: string; step: Step }[] =
      body.to === 'shipped'
        ? body.parcels.map(({ id, trackingNumber }) => ({
            id,
            step: {
              to: 'shipped',
              courier: { courier: body.courier, trackingNumber, url: null },
            },
          }))
        : body.ids.map((id) => ({ id, step: { to: body.to } }));
    const done: string[] = [];
    const failed: { id: string; number: string; code: string }[] = [];
    for (const { id, step } of steps) {
      try {
        await this.take(id, step, staff);
        done.push(id);
      } catch (error) {
        if (!(error instanceof StoreError)) throw error;
        const order = await this.prisma.order.findUnique({ where: { id } });
        failed.push({ id, number: order?.number ?? '', code: error.code });
      }
    }
    return { done, failed };
  }

  private async take(
    id: string,
    step: Step,
    staff: SignedInStaff,
  ): Promise<void> {
    const { to, version } = step;
    const rules = await this.stepRules();
    const work = async (tx: Tx) => {
      const order = await lockOrder(tx, id);
      if (version !== undefined && order.version !== version)
        throw versionConflict('order');
      assertMay(staff, permissionFor(order.status, to));
      if (canMove(order.status, to)) {
        await this.step(tx, order, step, staff, rules);
        return true;
      }
      await this.audit.write(tx, staff, {
        action: 'refusedStatus',
        entity: orderEntity(order),
        changes: [{ field: 'status', before: order.status, after: to }],
      });
      return false;
    };
    const moved = await (bringsStockBack(to)
      ? this.catalog.exclusive(work)
      : this.prisma.$transaction(work));
    // Thrown here and not inside, so the entry in the audit log is saved.
    if (!moved)
      throw conflict('INVALID_TRANSITION', 'This step is not possible now.');
    await this.messages.send(id);
  }

  /** What a step needs of the settings; read before its transaction. */
  async stepRules(): Promise<Settings['invoice']> {
    return (
      (await this.settings.find('invoice')) ?? { bin: '', vatPercent: null }
    );
  }

  /**
   * Takes an allowed step of a locked order. Inside CatalogStore.exclusive when it brings stock
   * back. Afterwards call `OrderMessagesService.send`.
   */
  async step(
    tx: Tx,
    order: Order,
    step: Step,
    staff: SignedInStaff,
    invoice: Settings['invoice'],
  ): Promise<void> {
    const { to } = step;
    const now = new Date();
    if (step.to === 'shipped') {
      const courier = await tx.courier.findFirst({
        where: { id: step.courier.courier, active: true, deletedAt: null },
      });
      if (!courier) throw badChoice('courier.courier');
    }
    const moved = await tx.order.update({
      where: { id: order.id },
      data: {
        status: to,
        money: moneyOf(to, order),
        version: { increment: 1 },
        events: { create: { status: to, at: now } },
        ...(to === 'confirmed' && {
          callAt: null,
          ...(await invoiceFor(tx, order, invoice, now)),
        }),
        ...(step.to === 'shipped' && {
          shippedAt: now,
          courier: step.courier.courier,
          trackingNumber: step.courier.trackingNumber,
          trackingUrl: step.courier.url,
        }),
        ...(to === 'delivered' && { deliveredAt: now }),
        ...(step.to === 'cancelled' && { cancelReason: step.reason }),
      },
      include: { lines: true, courierInfo: true },
    });
    await this.audit.write(tx, staff, {
      action: 'changedStatus',
      entity: orderEntity(order),
      changes: [{ field: 'status', before: order.status, after: to }],
    });
    if (bringsStockBack(to)) {
      await moveStock(
        tx,
        moved.lines.map((line) => ({ ...line, change: line.qty })),
        {
          reason: to === 'cancelled' ? 'cancelled' : 'return',
          by: staff.staff.name,
          order,
        },
      );
      await this.catalog.markChanged(tx);
      await openAdvanceRefund(tx, moved, staff.staff.name);
    }
    if (to === 'confirmed' || to === 'shipped' || to === 'cancelled')
      await this.messages.writeNews(tx, to, {
        ...moved,
        trackingUrl: trackingUrlOf(moved),
      });
  }

  /** Who gets the parcel and where, until it ships. The customer agreed to the total, so it stays. */
  async setContact(
    id: string,
    { version, address }: Contact,
    staff: SignedInStaff,
  ) {
    const setting = await this.settings.get('delivery');
    await this.prisma.$transaction(async (tx) => {
      const order = await lockOrder(tx, id);
      if (order.version !== version) throw versionConflict('order');
      if (!isWithShop(order.status))
        throw conflict('ORDER_SHIPPED', 'The parcel is already on its way.');
      const zone = deliveryTo(setting, address.districtCode);
      const moves = zone.id !== order.zone;
      // Within the zone the fee is the one of the day it was ordered, whatever it is today. A code
      // for free delivery stays good.
      const items = order.subtotal - order.discount;
      if (
        moves &&
        order.deliverySaved === 0 &&
        deliveryFee(setting, address.districtCode, items) !== order.deliveryFee
      )
        throw conflict(
          'FEE_WOULD_CHANGE',
          'This district has another delivery fee.',
        );
      const before = addressOf(order);
      const fields = Object.keys(before) as (keyof typeof before)[];
      // Another number is another customer.
      const customer =
        address.phone === order.phone ? null : await customerFor(tx, address);
      await tx.order.update({
        where: { id },
        data: {
          ...address,
          ...(customer && { customerId: customer.id }),
          ...(moves && {
            zone: zone.id,
            zoneName: zone.name,
            etaMin: zone.etaDays.min,
            etaMax: zone.etaDays.max,
          }),
          version: { increment: 1 },
        },
      });
      await this.audit.write(tx, staff, {
        action: 'updated',
        entity: orderEntity(order),
        // Which fields, never the customer's old or new details.
        changes: fields
          .filter((field) => before[field] !== address[field])
          .map((field) => ({ field, before: null, after: null })),
      });
    });
    return this.one(id, staff);
  }

  /** Doesn't raise the version: a note never stands in the way of someone's change. */
  async addNote(id: string, { text }: Note, staff: SignedInStaff) {
    await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id } });
      if (!order) throw orderNotFound();
      await writeNote(tx, id, text, staff);
      await this.audit.write(tx, staff, {
        action: 'addedNote',
        entity: orderEntity(order),
      });
    });
    return this.one(id, staff);
  }

  /** Only by the one who wrote it. A deleted note is gone for good. */
  async changeNote(
    id: string,
    noteId: string,
    text: string | null,
    staff: SignedInStaff,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const note = await tx.orderNote.findFirst({
        where: { id: noteId, orderId: id },
        include: { order: true },
      });
      if (!note) throw notFound('This note does not exist.');
      if (note.authorId !== staff.staff.id) throw forbidden();
      if (text === null) await tx.orderNote.delete({ where: { id: noteId } });
      else await tx.orderNote.update({ where: { id: noteId }, data: { text } });
      await this.audit.write(tx, staff, {
        action: text === null ? 'deleted' : 'updated',
        entity: orderEntity(note.order),
        changes: [{ field: 'note', before: null, after: null }],
      });
    });
  }

  /**
   * The courier paid the shop for these. Orders it can't be true of are left out of the answer.
   * Payouts do the same with the courier's list (PayoutsService).
   */
  async settle(ids: string[], staff: SignedInStaff) {
    const settled = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT 1 FROM "Order" WHERE "id" = ANY(${ids}) ORDER BY "id" FOR UPDATE`;
      const orders = await tx.order.findMany({
        where: { id: { in: ids }, money: 'collected' },
      });
      for (const order of orders)
        await recordPayment(tx, order, {
          direction: 'in',
          method: 'courier',
          amount: stillOpen(order),
          by: staff.staff.name,
        });
      await this.audit.write(
        tx,
        staff,
        ...orders.map((order): AuditRecord => ({
          action: 'updated',
          entity: orderEntity(order),
          changes: [{ field: 'money', before: 'collected', after: 'settled' }],
        })),
      );
      return new Set(orders.map(({ id }) => id));
    });
    return { updated: [...new Set(ids)].filter((id) => settled.has(id)) };
  }
}

export const orderNotFound = () => notFound('This order does not exist.');

/** One change to an order at a time. After the catalogue's lock, never before it. */
export async function lockOrder(tx: Tx, id: string): Promise<Order> {
  await tx.$queryRaw`SELECT 1 FROM "Order" WHERE "id" = ${id} FOR UPDATE`;
  const order = await tx.order.findUnique({ where: { id } });
  if (!order) throw orderNotFound();
  return order;
}

export async function writeNote(
  tx: Tx,
  orderId: string,
  text: string,
  { staff }: SignedInStaff,
): Promise<void> {
  await tx.orderNote.create({
    data: {
      id: newId('note'),
      orderId,
      author: staff.name,
      authorId: staff.id,
      text,
    },
  });
}

export function whereOf(filters: OrderFilters): Prisma.OrderWhereInput {
  const { q, status, payment, source, tag, courier, district, call } = filters;
  const [gte, lt] = filters.amount ? AMOUNTS[filters.amount] : [];
  return {
    status,
    money: payment,
    source,
    courier,
    districtCode: district,
    placedAt: within(filters),
    total: { gte, lt },
    ...(tag && { tags: { has: tag } }),
    AND: [q ? { OR: matches(q) } : {}, call ? callDue() : {}],
  };
}

/** Part of an order number, or of a phone number however it is written: 017…, 88017…, +880 17…. */
export function matches(q: string): Prisma.OrderWhereInput[] {
  const digits = phoneDigits(q);
  return [
    { number: { contains: q.toUpperCase() } },
    ...(digits ? [{ phone: { contains: digits } }] : []),
  ];
}

/** The digits of a phone number, or part of one, that every way of writing it has; or null. */
export function phoneDigits(q: string): string | null {
  const digits = q.replace(/\D/g, '').replace(/^(?:880|0)/, '');
  return digits.length >= 4 ? digits : null;
}
