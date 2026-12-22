import { randomInt } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { newId } from '../../core/store-api/new-id.js';
import { notFound, rateLimited } from '../../core/store-api/store-error.js';
import { WithMeta } from '../../core/store-api/store-envelope.interceptor.js';
import type { Order, Prisma, User } from '../../generated/prisma/client.js';
import type { PaymentMethod } from '../../generated/prisma/enums.js';
import type { Catalog, CatalogSku } from '../catalog/catalog.types.js';
import { photoOf } from '../catalog/sku.js';
import { colourOf } from '../catalog/shop-options.js';
import { toFileId } from '../media/media-id.js';
import type { Shopper } from '../store-auth/shopper.guard.js';
import type { Address } from './address.js';
import { OrderMessagesService } from './order-messages.service.js';
import { takeStock } from './order-stock.js';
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

/** A checkout that passed every check. */
export interface NewOrder {
  checkoutId: string;
  userId: string | null;
  sessionHash: string | null;
  address: Address;
  paymentMethod: PaymentMethod;
  delivery: {
    id: string;
    name: string;
    etaDays: { min: number; max: number };
  };
  lines: { sku: CatalogSku; qty: number; price: number }[];
  subtotal: number;
  deliveryFee: number;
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
    const { lines, delivery, subtotal, deliveryFee, address } = input;
    const rows = lines.map(({ sku, qty, price }, position) => {
      const { product, colour, size } = sku;
      const { mediaId, src, alt, width, height } = photoOf(sku);
      return {
        position,
        productId: product.id,
        slug: product.slug,
        name: product.name,
        colour,
        colourName: colourOf(catalog.options, colour).name,
        size,
        qty,
        unitPrice: price,
        mediaId,
        src,
        alt,
        width,
        height,
      };
    });
    const order = await tx.order.create({
      data: {
        id: newId('ord'),
        number: await freeNumber(tx),
        checkoutId: input.checkoutId,
        userId: input.userId,
        sessionHash: input.sessionHash,
        paymentMethod: input.paymentMethod,
        ...address,
        zone: delivery.id,
        zoneName: delivery.name,
        etaMin: delivery.etaDays.min,
        etaMax: delivery.etaDays.max,
        subtotal,
        deliveryFee,
        total: subtotal + deliveryFee,
        lines: { createMany: { data: rows } },
        events: { create: { status: 'placed' } },
      },
    });
    await takeStock(tx, rows);
    await recordPhotos(tx, order.id, rows);
    await this.messages.writeNewOrder(
      tx,
      order,
      rows.reduce((sum, row) => sum + row.qty, 0),
    );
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
      include: { events: orderRows.events },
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
async function recordPhotos(
  tx: Tx,
  orderId: string,
  lines: { mediaId: string }[],
): Promise<void> {
  const files = await tx.mediaFile.findMany({
    where: {
      id: { in: lines.flatMap(({ mediaId }) => toFileId(mediaId) ?? []) },
    },
    select: { id: true },
  });
  await tx.mediaUsage.createMany({
    data: files.map(({ id }) => ({
      mediaFileId: id,
      entityType: 'order',
      entityId: orderId,
      field: 'lines',
    })),
  });
}
