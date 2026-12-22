import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service.js';
import { newId } from '../../core/store-api/new-id.js';
import {
  conflict,
  notFound,
  StoreError,
  versionConflict,
} from '../../core/store-api/store-error.js';
import { addDays, startOfDhakaDay } from '../../core/time/dhaka-day.js';
import type { Order, Prisma } from '../../generated/prisma/client.js';
import type { DeliveryStatus } from '../../generated/prisma/enums.js';
import { CatalogStore } from '../catalog/catalog.store.js';
import { ShopSettingsService } from '../content/shop-settings.service.js';
import { AuditService, type AuditRecord } from '../staff/audit.service.js';
import { permissionsOf } from '../staff/permissions.js';
import type { SignedInStaff } from '../staff/staff.guard.js';
import { StorefrontCacheService } from '../storefront-cache/storefront-cache.service.js';
import { stockTags } from '../storefront-cache/storefront-cache.js';
import { deliveryFee, deliveryTo } from './delivery.js';
import { OrderMessagesService } from './order-messages.service.js';
import {
  bringsStockBack,
  canMove,
  isWithShop,
  moneyAfter,
  permissionFor,
} from './order-moves.js';
import { returnStock } from './order-stock.js';
import {
  addressOf,
  adminOrderRows,
  summaryRows,
  toAdminOrder,
  toAdminRow,
} from './order-views.js';
import {
  ADMIN_PAGE_SIZE,
  type AdminOrderList,
  type Contact,
  type Move,
  type Note,
} from './order.schemas.js';

type Tx = Prisma.TransactionClient;

const asEntity = ({ id, number }: Order): AuditRecord['entity'] => ({
  type: 'order',
  id,
  label: `Order ${number}`,
});

const NEWEST_FIRST = [
  { placedAt: 'desc' },
  { id: 'desc' },
] satisfies Prisma.OrderOrderByWithRelationInput[];

/** What staff see of orders and do with them. Each change is in the audit log, or didn't happen. */
@Injectable()
export class AdminOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogStore,
    private readonly settings: ShopSettingsService,
    private readonly audit: AuditService,
    private readonly messages: OrderMessagesService,
    private readonly storefront: StorefrontCacheService,
  ) {}

  async list({ page, ...filters }: AdminOrderList) {
    const where = whereOf(filters);
    const [orders, total, counts] = await Promise.all([
      this.prisma.order.findMany({
        where,
        include: summaryRows,
        orderBy: NEWEST_FIRST,
        skip: (page - 1) * ADMIN_PAGE_SIZE,
        take: ADMIN_PAGE_SIZE,
      }),
      this.prisma.order.count({ where }),
      this.counts(),
    ]);
    return {
      items: orders.map(toAdminRow),
      page,
      pageSize: ADMIN_PAGE_SIZE,
      total,
      counts,
    };
  }

  async newest(count: number) {
    const orders = await this.prisma.order.findMany({
      include: summaryRows,
      orderBy: NEWEST_FIRST,
      take: count,
    });
    return orders.map(toAdminRow);
  }

  /** What waits to be done, over all orders. */
  async counts() {
    const groups = await this.prisma.order.groupBy({
      by: ['status'],
      _count: { _all: true },
    });
    const count = (status: DeliveryStatus) =>
      groups.find((group) => group.status === status)?._count._all ?? 0;
    return {
      toConfirm: count('placed'),
      toShip: count('packed'),
      onTheWay: count('shipped'),
      failed: count('delivery_failed'),
    };
  }

  async one(id: string) {
    return toAdminOrder(await load(this.prisma, id));
  }

  /** The next step of the parcel. A step that isn't allowed is refused, and logged too. */
  async move(id: string, move: Move, staff: SignedInStaff) {
    const { to, version } = move;
    const step = async (tx: Tx) => {
      const order = await lock(tx, id);
      if (order.version !== version) throw versionConflict('order');
      const permission = permissionFor(order.status, to);
      if (!permissionsOf(staff.staff.role).includes(permission))
        throw new StoreError(403, 'FORBIDDEN', 'Forbidden.');

      const allowed = canMove(order.status, to);
      await this.audit.write(tx, staff, {
        action: allowed ? 'changedStatus' : 'refusedStatus',
        entity: asEntity(order),
        changes: [{ field: 'status', before: order.status, after: to }],
      });
      if (!allowed) return null;

      const moved = await tx.order.update({
        where: { id },
        data: {
          status: to,
          money: moneyAfter(to),
          version: { increment: 1 },
          events: { create: { status: to } },
          ...(move.to === 'shipped' && {
            courier: move.courier.courier,
            trackingNumber: move.courier.trackingNumber,
            trackingUrl: move.courier.url,
          }),
          ...(move.to === 'cancelled' && { cancelReason: move.reason }),
        },
        include: { lines: true },
      });
      if (bringsStockBack(to)) {
        await returnStock(tx, moved.lines);
        await this.catalog.markChanged(tx);
      }
      if (to === 'confirmed' || to === 'shipped' || to === 'cancelled')
        await this.messages.writeNews(tx, to, moved);
      return moved;
    };

    const moved = await (bringsStockBack(to)
      ? this.catalog.exclusive(step)
      : this.prisma.$transaction(step));
    // Thrown here and not inside, so the entry in the audit log is saved.
    if (!moved)
      throw conflict('INVALID_TRANSITION', 'This step is not possible now.');
    await this.messages.send(id);
    if (bringsStockBack(to))
      await this.storefront.refresh(
        moved.lines.flatMap((line) => stockTags(line.productId)),
      );
    return this.one(id);
  }

  /** Who gets the parcel and where, until it ships. The customer agreed to the total, so it stays. */
  async setContact(
    id: string,
    { version, address }: Contact,
    staff: SignedInStaff,
  ) {
    const setting = await this.settings.get('delivery');
    await this.prisma.$transaction(async (tx) => {
      const order = await lock(tx, id);
      if (order.version !== version) throw versionConflict('order');
      if (!isWithShop(order.status))
        throw conflict('ORDER_SHIPPED', 'The parcel is already on its way.');
      const zone = deliveryTo(setting, address.districtCode);
      const moves = zone.id !== order.zone;
      // Within the zone the fee is the one of the day it was ordered, whatever it is today.
      if (
        moves &&
        deliveryFee(setting, address.districtCode, order.subtotal) !==
          order.deliveryFee
      )
        throw conflict(
          'FEE_WOULD_CHANGE',
          'This district has another delivery fee.',
        );
      const before = addressOf(order);
      const fields = Object.keys(before) as (keyof typeof before)[];
      await tx.order.update({
        where: { id },
        data: {
          ...address,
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
        entity: asEntity(order),
        // Which fields, never the customer's old or new details.
        changes: fields
          .filter((field) => before[field] !== address[field])
          .map((field) => ({ field, before: null, after: null })),
      });
    });
    return this.one(id);
  }

  /** Doesn't raise the version: a note never stands in the way of someone's change. */
  async addNote(id: string, { text }: Note, staff: SignedInStaff) {
    await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id } });
      if (!order) throw orderNotFound();
      await tx.orderNote.create({
        data: {
          id: newId('note'),
          orderId: id,
          author: staff.staff.name,
          text,
        },
      });
      await this.audit.write(tx, staff, {
        action: 'addedNote',
        entity: asEntity(order),
      });
    });
    return this.one(id);
  }

  /** The courier paid the shop for these. Orders it can't be true of are left out of the answer. */
  async settle(ids: string[], staff: SignedInStaff) {
    const settled = await this.prisma.$transaction(async (tx) => {
      const orders = await tx.order.updateManyAndReturn({
        where: { id: { in: ids }, money: 'collected' },
        data: { money: 'settled', version: { increment: 1 } },
      });
      await this.audit.write(
        tx,
        staff,
        ...orders.map((order): AuditRecord => ({
          action: 'updated',
          entity: asEntity(order),
          changes: [{ field: 'money', before: 'collected', after: 'settled' }],
        })),
      );
      return new Set(orders.map(({ id }) => id));
    });
    return { updated: [...new Set(ids)].filter((id) => settled.has(id)) };
  }
}

const orderNotFound = () => notFound('This order does not exist.');

async function load(db: Tx, id: string) {
  const order = await db.order.findUnique({
    where: { id },
    include: adminOrderRows,
  });
  if (!order) throw orderNotFound();
  return order;
}

/** One change to an order at a time. After the catalogue's lock, never before it. */
async function lock(tx: Tx, id: string): Promise<Order> {
  await tx.$queryRaw`SELECT 1 FROM "Order" WHERE "id" = ${id} FOR UPDATE`;
  const order = await tx.order.findUnique({ where: { id } });
  if (!order) throw orderNotFound();
  return order;
}

function whereOf({
  q,
  status,
  payment,
  from,
  to,
}: Omit<AdminOrderList, 'page'>): Prisma.OrderWhereInput {
  return {
    status,
    money: payment,
    placedAt: {
      gte: from && startOfDhakaDay(from),
      lt: to && startOfDhakaDay(addDays(to, 1)),
    },
    ...(q && { OR: matches(q) }),
  };
}

/** Part of an order number, or of a phone number however it is written: 017…, 88017…, +880 17…. */
function matches(q: string): Prisma.OrderWhereInput[] {
  const digits = q.replace(/\D/g, '').replace(/^(?:880|0)/, '');
  return [
    { number: { contains: q.toUpperCase() } },
    ...(digits.length >= 4 ? [{ phone: { contains: digits } }] : []),
  ];
}
