import { Injectable } from '@nestjs/common';
import { oneAtATime } from '../../core/database/one-at-a-time.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { pageOfAll, sortRows } from '../../core/store-api/list-query.js';
import { newId } from '../../core/store-api/new-id.js';
import { notFound, versionConflict } from '../../core/store-api/store-error.js';
import { DAY } from '../../core/time/dhaka-day.js';
import type { Courier, Order, Prisma } from '../../generated/prisma/client.js';
import { money } from '../catalog/product-facts.js';
import { inUse, ItemKinds, MAX_USES } from '../items/item-kinds.js';
import { matches } from '../orders/admin-orders.service.js';
import { toCollect } from '../orders/order-money.js';
import { trackingUrlOf } from '../orders/order-views.js';
import {
  AuditService,
  changedFields,
  type Actor,
} from '../staff/audit.service.js';
import { nameTaken, sameName } from '../staff/roles.service.js';
import type {
  CourierCreate,
  CourierUpdate,
  ParcelList,
} from './billing.schemas.js';

type Tx = Prisma.TransactionClient;

const AUDITED = [
  'name',
  'phone',
  'trackingLink',
  'feeInside',
  'feeOutside',
  'active',
] as const;

const asEntity = ({ id, name }: Courier) => ({
  type: 'courier',
  id,
  label: name,
});

const toAnswer = (courier: Courier) => ({
  id: courier.id,
  name: courier.name,
  phone: courier.phone,
  trackingLink: courier.trackingLink,
  fees: {
    inside_dhaka: courier.feeInside,
    outside_dhaka: courier.feeOutside,
  },
  active: courier.active,
  version: courier.version,
});

const toColumns = ({ fees, ...courier }: CourierCreate) => ({
  ...courier,
  feeInside: fees.inside_dhaka,
  feeOutside: fees.outside_dhaka,
});

/** What the courier charges the shop for this parcel. */
export const feeOf = (
  courier: Pick<Courier, 'feeInside' | 'feeOutside'>,
  { zone }: Pick<Order, 'zone'>,
) => (zone === 'inside_dhaka' ? courier.feeInside : courier.feeOutside);

/** Who brings the parcels, and the parcels that are with them. */
@Injectable()
export class CouriersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    kinds: ItemKinds,
  ) {
    kinds.register<Courier>({
      kind: 'couriers',
      area: 'couriers',
      entityType: 'courier',
      table: (tx) => tx.courier,
      nameOf: ({ name }) => name,
      activeAs: (active) => ({ active }),
      assertDeletable: async (tx, { id }) => {
        const orders = await tx.order.findMany({
          where: { courier: id },
          select: { id: true, number: true },
          orderBy: { placedAt: 'desc' },
          take: MAX_USES,
        });
        const payouts = await tx.payout.findMany({
          where: { courierId: id },
          select: { id: true, reference: true },
          orderBy: { createdAt: 'desc' },
          take: MAX_USES,
        });
        const uses = [
          ...orders.map((order) => ({
            kind: 'orders',
            id: order.id,
            label: order.number,
          })),
          ...payouts.map((payout) => ({
            kind: 'payouts',
            id: payout.id,
            label: payout.reference,
          })),
        ];
        if (uses.length > 0) throw inUse(uses);
      },
      assertRestorable: async (tx, { name }) => {
        if (await isTaken(tx, name)) throw nameTaken('courier');
      },
    });
  }

  async list() {
    const couriers = await this.prisma.courier.findMany({
      where: { deletedAt: null },
      orderBy: [{ active: 'desc' }, { name: 'asc' }],
    });
    return { items: couriers.map(toAnswer) };
  }

  create(input: CourierCreate, actor: Actor) {
    return this.inTurn(async (tx) => {
      if (await isTaken(tx, input.name)) throw nameTaken('courier');
      const courier = await tx.courier.create({
        data: { id: newId('cur'), ...toColumns(input) },
      });
      await this.audit.write(tx, actor, {
        action: 'created',
        entity: asEntity(courier),
      });
      return toAnswer(courier);
    });
  }

  update(id: string, { version, ...input }: CourierUpdate, actor: Actor) {
    return this.inTurn(async (tx) => {
      const before = await tx.courier.findUnique({ where: { id } });
      if (!before || before.deletedAt)
        throw notFound('This courier does not exist.');
      if (before.version !== version) throw versionConflict('courier');
      if (await isTaken(tx, input.name, id)) throw nameTaken('courier');
      const after = await tx.courier.update({
        where: { id },
        data: { ...toColumns(input), version: version + 1 },
      });
      await this.audit.write(tx, actor, {
        action: 'updated',
        entity: asEntity(after),
        changes: changedFields(AUDITED, before, after),
      });
      return toAnswer(after);
    });
  }

  /** Parcels a courier has now. There are never many, so they are read at once. */
  async parcels({ q, courier, state, sort, ...page }: ParcelList) {
    const orders = await this.prisma.order.findMany({
      where: {
        status: { in: ['shipped', 'delivery_failed'] },
        courier: courier ?? { not: null },
        ...(q && {
          OR: [
            ...matches(q),
            { trackingNumber: { contains: q, mode: 'insensitive' } },
          ],
        }),
      },
      include: { courierInfo: true },
    });
    const now = Date.now();
    const rows = orders
      .map((order) => {
        const shippedAt = order.shippedAt ?? order.placedAt;
        const days = Math.floor((now - shippedAt.getTime()) / DAY);
        return { order, shippedAt, days, state: stateOf(order, days) };
      })
      .filter((row) => !state || row.state === state)
      // The longest on their way first: those need somebody most.
      .sort((a, b) => a.shippedAt.getTime() - b.shippedAt.getTime());
    const sorted = sort
      ? sortRows(rows, sort, {
          days: ({ days }) => days,
          toCollect: ({ order }) => toCollect(order),
        })
      : rows;
    const { items, ...rest } = pageOfAll(sorted, page);
    return {
      items: items.map(({ order, shippedAt, days, state: now }) => ({
        order: { id: order.id, number: order.number },
        customer: { name: order.name, phone: order.phone },
        courier: {
          id: order.courier,
          name: order.courierInfo?.name ?? order.courier,
        },
        trackingNumber: order.trackingNumber ?? '',
        url: trackingUrlOf(order),
        state: now,
        shippedAt: shippedAt.toISOString(),
        days,
        toCollect: money(toCollect(order)),
      })),
      ...rest,
    };
  }

  private inTurn<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await oneAtATime(tx, 'couriers');
      return work(tx);
    });
  }
}

function stateOf({ status, etaMax }: Order, days: number) {
  if (status === 'delivery_failed') return 'failed' as const;
  return days > etaMax ? ('late' as const) : ('on_the_way' as const);
}

const isTaken = async (tx: Tx, name: string, selfId?: string) =>
  (await tx.courier.count({
    where: {
      name: sameName(name),
      deletedAt: null,
      ...(selfId && { id: { not: selfId } }),
    },
  })) > 0;
