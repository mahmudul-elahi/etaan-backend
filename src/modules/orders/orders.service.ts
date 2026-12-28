import { randomInt } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { newId } from '../../core/store-api/new-id.js';
import { notFound, rateLimited } from '../../core/store-api/store-error.js';
import { WithMeta } from '../../core/store-api/store-envelope.interceptor.js';
import type { Order, Prisma, User } from '../../generated/prisma/client.js';
import type {
  OrderSource,
  PaymentMethod,
} from '../../generated/prisma/enums.js';
import type { Catalog, CatalogSku } from '../catalog/catalog.types.js';
import { customerFor } from '../customers/customer-records.js';
import { recordMediaUse } from '../media/media-use.js';
import { notify } from '../notifications/notify.js';
import { moveStock } from '../stock/stock-moves.js';
import type { Shopper } from '../store-auth/shopper.guard.js';
import type { Address } from './address.js';
import { OrderMessagesService } from './order-messages.service.js';
import { snapshotOf } from './order-lines.js';
import { moneyOf } from './order-money.js';
import type { Amounts } from './order-pricing.js';
import {
  orderRows,
  summaryRows,
  toOrder,
  toSummary,
  toTracking,
} from './order-views.js';
import {
  MY_ORDERS_PAGE_SIZE,
  type Claim,
  type Track,
} from './order.schemas.js';

type Tx = Prisma.TransactionClient;

/** Guesses at one order's phone number, whoever makes them. */
const MAX_TRACK_TRIES = 5;
const TRACK_WINDOW = 10 * 60_000;

/** An order that passed every check, from a checkout or from staff. */
export interface NewOrder {
  source: OrderSource;
  /** The staff member who took it; null: the customer placed it in the shop. */
  by: string | null;
  checkoutId?: string;
  userId?: string | null;
  sessionHash?: string | null;
  address: Address;
  paymentMethod: PaymentMethod;
  delivery: {
    id: string;
    name: string;
    etaDays: { min: number; max: number };
  };
  lines: {
    sku: CatalogSku;
    qty: number;
    price: number;
    onSale: boolean;
    discounted?: boolean | null;
  }[];
  amounts: Amounts;
  /** `code` is "" for one that staff gave. */
  discount?: { id?: string; code: string; reason?: string } | null;
  tags?: string[];
}

const orderNotFound = () => notFound('This order does not exist.');

/** Orders as customers make and see them. Staff change them in AdminOrdersService. */
@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly messages: OrderMessagesService,
  ) {}

  /**
   * Saves the order with copies of everything it shows, and takes its pieces out of stock. Only
   * inside CatalogStore.exclusive: that is what keeps the last piece from being sold twice.
   */
  async create(tx: Tx, catalog: Catalog, input: NewOrder): Promise<Order> {
    const { source, by, lines, delivery, address, amounts, discount } = input;
    const rows = lines.map((line, position) => ({
      position,
      ...snapshotOf(catalog, line.sku, line),
    }));
    const customer = await customerFor(tx, address);
    const order = await tx.order.create({
      data: {
        id: newId('ord'),
        number: await freeNumber(tx),
        source,
        checkoutId: input.checkoutId,
        userId: input.userId,
        sessionHash: input.sessionHash,
        customerId: customer.id,
        paymentMethod: input.paymentMethod,
        money: moneyOf('placed', { total: amounts.total, paid: 0 }),
        ...address,
        zone: delivery.id,
        zoneName: delivery.name,
        etaMin: delivery.etaDays.min,
        etaMax: delivery.etaDays.max,
        ...amounts,
        discountCode: discount?.code,
        discountId: discount?.id,
        discountReason: discount?.reason,
        tags: input.tags,
        lines: { createMany: { data: rows } },
        events: { create: { status: 'placed' } },
      },
    });
    await moveStock(
      tx,
      rows.map((row) => ({ ...row, change: -row.qty })),
      { reason: 'order', by, order },
    );
    await recordPhotos(tx, order.id, rows);
    // They called instead of finishing, or came back: nobody has to call them any more.
    await tx.checkout.updateMany({
      where: {
        phone: address.phone,
        status: 'open',
        result: { not: 'ordered' },
      },
      data: { result: 'ordered', resultBy: by },
    });
    if (by === null) {
      await notify(tx, {
        kind: 'order',
        targetId: order.id,
        label: order.number,
      });
      await this.messages.writeNewOrder(
        tx,
        order,
        rows.reduce((sum, row) => sum + row.qty, 0),
      );
    }
    return order;
  }

  async mine(user: User, page: number) {
    const where = { userId: user.id };
    const [orders, total] = await this.prisma.$transaction([
      this.prisma.order.findMany({
        where,
        include: summaryRows,
        orderBy: [{ placedAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * MY_ORDERS_PAGE_SIZE,
        take: MY_ORDERS_PAGE_SIZE,
      }),
      this.prisma.order.count({ where }),
    ]);
    return new WithMeta(orders.map(toSummary), {
      pagination: {
        page,
        pageSize: MY_ORDERS_PAGE_SIZE,
        total,
        totalPages: Math.ceil(total / MY_ORDERS_PAGE_SIZE),
      },
    });
  }

  /** For the customer it belongs to and the device it was placed on; to others it doesn't exist. */
  async one(shopper: Shopper, id: string) {
    const order = await this.prisma.order.findUnique({
      where: { id },
      include: orderRows,
    });
    if (!order || !isTheirs(order, shopper)) throw orderNotFound();
    return toOrder(order);
  }

  /** A wrong number and a wrong phone look the same, and take the same number of tries. */
  async track({ orderNumber, phone }: Track) {
    const key = `store:track:${orderNumber}`;
    const tries = await this.redis.increment(key, TRACK_WINDOW);
    if (tries > MAX_TRACK_TRIES) throw rateLimited(TRACK_WINDOW / 1000);
    const order = await this.prisma.order.findUnique({
      where: { number: orderNumber },
      include: { events: orderRows.events, courierInfo: orderRows.courierInfo },
    });
    if (order?.phone !== phone) throw orderNotFound();
    // The right phone: looking again is no guess.
    await this.redis.del(key);
    return toTracking(order);
  }

  /** After a sign-in: the customer's guest orders become theirs. */
  async claim({ user, sessionHash }: Shopper & { user: User }, claim: Claim) {
    const mine: Prisma.OrderWhereInput[] = [];
    // Placed on this device a moment ago.
    if (claim.orderId && sessionHash)
      mine.push({ id: claim.orderId, sessionHash });
    // Only a number they proved is theirs: anyone can type any phone on an order.
    if (user.phone && user.phoneVerified) mine.push({ phone: user.phone });
    if (mine.length === 0) return { linked: [] };
    const linked = await this.prisma.order.updateManyAndReturn({
      where: { userId: null, OR: mine },
      data: { userId: user.id },
      select: { id: true },
    });
    return { linked: linked.map(({ id }) => id) };
  }
}

const isTheirs = (order: Order, { user, sessionHash }: Shopper) =>
  (user !== null && order.userId === user.id) ||
  (sessionHash !== null && order.sessionHash === sessionHash);

/** Orders are made one at a time (CatalogStore.exclusive), so a free number stays free. */
async function freeNumber(tx: Tx): Promise<string> {
  for (;;) {
    const digits = String(randomInt(0, 100_000_000)).padStart(8, '0');
    const number = `ET-${digits}`;
    if ((await tx.order.count({ where: { number } })) === 0) return number;
  }
}

/** The photos stay as long as the order does, whatever happens to the product. */
export const recordPhotos = (
  tx: Tx,
  orderId: string,
  lines: { mediaId: string }[],
): Promise<void> =>
  recordMediaUse(
    tx,
    { entityType: 'order', entityId: orderId, field: 'lines' },
    lines.map(({ mediaId }) => mediaId),
  );
