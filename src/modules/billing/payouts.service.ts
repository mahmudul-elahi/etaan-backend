import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service.js';
import { listOf, rowsOf, sortOf } from '../../core/store-api/list-query.js';
import { newId } from '../../core/store-api/new-id.js';
import {
  badChoice,
  conflict,
  notFound,
  versionConflict,
} from '../../core/store-api/store-error.js';
import type { Courier, Order, Prisma } from '../../generated/prisma/client.js';
import { money } from '../catalog/product-facts.js';
import { notify } from '../notifications/notify.js';
import { orderEntity } from '../orders/admin-orders.service.js';
import { stillOpen } from '../orders/order-money.js';
import { AuditService, type Actor } from '../staff/audit.service.js';
import type {
  Explanation,
  PayoutCreate,
  PayoutList,
} from './billing.schemas.js';
import { feeOf } from './couriers.service.js';
import { recordPayment } from './payments.js';

const MAX_OPEN = 200;

const rows = {
  courier: { select: { name: true } },
  _count: { select: { parcels: true } },
} satisfies Prisma.PayoutInclude;
type PayoutRow = Prisma.PayoutGetPayload<{ include: typeof rows }>;

const toRow = (payout: PayoutRow) => ({
  id: payout.id,
  courier: payout.courierId,
  name: payout.courier.name,
  paidAt: payout.paidAt,
  reference: payout.reference,
  parcels: payout._count.parcels,
  expected: money(payout.expected),
  received: money(payout.received),
  status: payout.status,
});

const toParcel = (
  order: Pick<Order, 'id' | 'number' | 'trackingNumber' | 'deliveredAt'>,
  { cash, fee }: { cash: number; fee: number },
) => ({
  orderId: order.id,
  number: order.number,
  trackingNumber: order.trackingNumber ?? '',
  deliveredAt: order.deliveredAt?.toISOString() ?? null,
  cash: money(cash),
  fee: money(fee),
});

const parcelMoney = (
  order: Pick<Order, 'total' | 'paid' | 'refunded' | 'zone'>,
  courier: Pick<Courier, 'feeInside' | 'feeOutside'>,
) => ({ cash: stillOpen(order), fee: feeOf(courier, order) });

const asEntity = ({ id }: { id: string }, name: string, reference: string) => ({
  type: 'payout',
  id,
  label: `${name}, ${reference}`,
});

/** Money the couriers pay the shop, compared with the parcels they delivered. */
@Injectable()
export class PayoutsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list({ courier, status, sort, ...page }: PayoutList) {
    const where = { courierId: courier, status };
    const { field, order } = sortOf(sort ?? '-paidAt');
    const [payouts, total] = await Promise.all([
      this.prisma.payout.findMany({
        where,
        include: rows,
        orderBy: [{ [field]: order }, { createdAt: 'desc' }, { id: 'desc' }],
        ...rowsOf(page),
      }),
      this.prisma.payout.count({ where }),
    ]);
    return listOf(payouts.map(toRow), total, page);
  }

  /** Delivered, and the courier still has the money. */
  async openParcels(courierId: string) {
    const courier = await this.prisma.courier.findUnique({
      where: { id: courierId },
    });
    if (!courier) throw badChoice('courier');
    const orders = await this.prisma.order.findMany({
      where: { courier: courierId, money: 'collected', payoutParcel: null },
      orderBy: [{ deliveredAt: 'asc' }, { id: 'asc' }],
      take: MAX_OPEN,
    });
    return {
      items: orders.map((order) =>
        toParcel(order, parcelMoney(order, courier)),
      ),
    };
  }

  async one(id: string) {
    const payout = await this.prisma.payout.findUnique({
      where: { id },
      include: {
        ...rows,
        parcels: { include: { order: true }, orderBy: { orderId: 'asc' } },
      },
    });
    if (!payout) throw notFound('This payout does not exist.');
    return {
      ...toRow(payout),
      version: payout.version,
      note: payout.note,
      explanation: payout.explanation,
      parcels: payout.parcels.map(({ order, ...parcel }) =>
        toParcel(order, parcel),
      ),
    };
  }

  /** Every order of it is settled, whether the sum is right or not: a difference is explained. */
  async create({ orderIds, ...input }: PayoutCreate, actor: Actor) {
    const by = actor.staff.name;
    const id = await this.prisma.$transaction(
      async (tx) => {
        const courier = await tx.courier.findUnique({
          where: { id: input.courier },
        });
        if (!courier) throw badChoice('courier');
        await tx.$queryRaw`
          SELECT 1 FROM "Order" WHERE "id" = ANY(${orderIds}) ORDER BY "id" FOR UPDATE`;
        const orders = await tx.order.findMany({
          where: { id: { in: orderIds } },
          include: { payoutParcel: true },
          orderBy: { id: 'asc' },
        });
        if (
          orders.length !== orderIds.length ||
          orders.some((order) => order.courier !== courier.id)
        )
          throw badChoice('orderIds');
        const paid = orders.filter(
          (order) => order.payoutParcel || order.money === 'settled',
        );
        if (paid.length > 0)
          throw conflict('ALREADY_PAID', 'Some of these are paid already.', {
            orderIds: paid.map((order) => order.id),
          });
        // Not delivered yet, cancelled…
        if (orders.some((order) => order.money !== 'collected'))
          throw badChoice('orderIds');

        const parcels = orders.map((order) => ({
          order,
          ...parcelMoney(order, courier),
        }));
        const expected = parcels.reduce(
          (sum, { cash, fee }) => sum + cash - fee,
          0,
        );
        const { received, reference } = input;
        const status = statusOf(received, expected);
        const payout = await tx.payout.create({
          data: {
            id: newId('pyt'),
            courierId: courier.id,
            paidAt: input.paidAt,
            reference,
            received,
            expected,
            status,
            note: input.note,
            by,
            parcels: {
              create: parcels.map(({ order, cash, fee }) => ({
                orderId: order.id,
                cash,
                fee,
              })),
            },
          },
        });
        for (const { order, cash } of parcels) {
          const { payoutParcel: _none, ...row } = order;
          await recordPayment(tx, row, {
            direction: 'in',
            method: 'courier',
            amount: cash,
            reference,
            by,
            payoutId: payout.id,
          });
        }
        if (status !== 'matched')
          await notify(tx, {
            kind: 'payout',
            targetId: payout.id,
            label: `${courier.name}, ${reference}`,
          });
        await this.audit.write(
          tx,
          actor,
          {
            action: 'settled',
            entity: asEntity(payout, courier.name, reference),
            changes: [
              { field: 'expected', before: null, after: String(expected) },
              { field: 'received', before: null, after: String(received) },
              { field: 'parcels', before: null, after: String(orders.length) },
            ],
          },
          ...orders.map((order) => ({
            action: 'updated' as const,
            entity: orderEntity(order),
            changes: [
              { field: 'money', before: 'collected', after: 'settled' },
            ],
          })),
        );
        return payout.id;
      },
      { timeout: 20_000 },
    );
    return this.one(id);
  }

  async explain(id: string, { reason, version }: Explanation, actor: Actor) {
    await this.prisma.$transaction(async (tx) => {
      const payout = await tx.payout.findUnique({
        where: { id },
        include: rows,
      });
      if (!payout) throw notFound('This payout does not exist.');
      if (payout.version !== version) throw versionConflict('payout');
      if (payout.status !== 'short' && payout.status !== 'over')
        throw conflict('INVALID_TRANSITION', 'There is nothing to explain.');
      const { count } = await tx.payout.updateMany({
        where: { id, version },
        data: {
          status: 'explained',
          explanation: reason,
          version: version + 1,
        },
      });
      if (count === 0) throw versionConflict('payout');
      await this.audit.write(tx, actor, {
        action: 'updated',
        entity: asEntity(payout, payout.courier.name, payout.reference),
        changes: [
          { field: 'status', before: payout.status, after: 'explained' },
          { field: 'explanation', before: null, after: reason },
        ],
      });
    });
    return this.one(id);
  }
}

function statusOf(received: number, expected: number) {
  if (received === expected) return 'matched' as const;
  return received < expected ? ('short' as const) : ('over' as const);
}
