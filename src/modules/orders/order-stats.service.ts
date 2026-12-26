import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service.js';
import { addDays, startOfDhakaDay } from '../../core/time/dhaka-day.js';
import { Prisma } from '../../generated/prisma/client.js';
import {
  DeliveryStatus,
  type MoneyStatus,
  type OrderSource,
} from '../../generated/prisma/enums.js';

import { wholeTaka } from '../promotions/discount-rules.js';

/** Bangladesh days, both included. */
export interface Period {
  from: string;
  to: string;
}

/** The columns are UTC without a zone: say so, whatever zone the connection has. */
export const utc = (at: Date) =>
  Prisma.sql`(${at.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;

export const placedIn = ({ from, to }: Period) =>
  Prisma.sql`o."placedAt" >= ${utc(startOfDhakaDay(from))} AND o."placedAt" < ${utc(startOfDhakaDay(addDays(to, 1)))}`;

/** Cancelled and returned orders bring no money, so they aren't sales. */
export const IS_SALE = Prisma.sql`o."money" <> 'nothing_due'`;

/** Figures over the orders placed in a period. */
@Injectable()
export class OrderStatsService {
  constructor(private readonly prisma: PrismaService) {}

  async totals(period: Period) {
    const groups = await this.prisma.$queryRaw<
      {
        status: DeliveryStatus;
        money: MoneyStatus;
        orders: number;
        total: number;
        open: number;
      }[]
    >`
      SELECT o."status", o."money", COUNT(*)::int AS "orders", SUM(o."total")::float8 AS "total",
             SUM(o."total" - o."paid")::float8 AS "open"
      FROM "Order" o WHERE ${placedIn(period)}
      GROUP BY o."status", o."money"`;
    const add = (
      field: 'orders' | 'total' | 'open',
      counts: (group: (typeof groups)[number]) => boolean = () => true,
    ) => groups.filter(counts).reduce((sum, group) => sum + group[field], 0);
    const isSale = ({ money }: { money: MoneyStatus }) =>
      money !== 'nothing_due';
    const isDue = ({ money }: { money: MoneyStatus }) => money === 'due';

    const sales = add('total', isSale);
    const sold = add('orders', isSale);
    const orders = add('orders');
    const returned = add('orders', ({ status }) => status === 'returned');
    return {
      sales,
      orders,
      aov: sold ? wholeTaka(sales / sold) : 0,
      /** Percent, one decimal. */
      returnRate: orders ? Math.round((returned / orders) * 1000) / 10 : 0,
      codDue: add('open', isDue),
      codDueOrders: add('orders', isDue),
      byStatus: Object.values(DeliveryStatus).map((status) => ({
        status,
        count: add('orders', (group) => group.status === status),
      })),
    };
  }

  /** What the sold items cost the shop; those without a known cost count as nothing. */
  async cost(period: Period): Promise<number> {
    const [row] = await this.prisma.$queryRaw<{ cost: number }[]>`
      SELECT COALESCE(SUM(l."cost"::float8 * l."qty"), 0)::float8 AS "cost"
      FROM "OrderLine" l JOIN "Order" o ON o."id" = l."orderId"
      WHERE ${placedIn(period)} AND ${IS_SALE}`;
    return row?.cost ?? 0;
  }

  /** Percent of the orders whose customer had ordered before, one decimal. */
  async returning(period: Period): Promise<number> {
    const [row] = await this.prisma.$queryRaw<
      { orders: number; again: number }[]
    >`
      SELECT COUNT(*)::int AS "orders",
             COUNT(*) FILTER (WHERE EXISTS (
               SELECT 1 FROM "Order" e
               WHERE e."customerId" = o."customerId" AND e."placedAt" < o."placedAt"
             ))::int AS "again"
      FROM "Order" o WHERE ${placedIn(period)}`;
    return row?.orders ? Math.round((row.again / row.orders) * 1000) / 10 : 0;
  }

  bySource(period: Period) {
    return this.prisma.$queryRaw<{ source: OrderSource; count: number }[]>`
      SELECT o."source", COUNT(*)::int AS "count" FROM "Order" o
      WHERE ${placedIn(period)} GROUP BY 1 ORDER BY "count" DESC, 1`;
  }

  bestSizes(period: Period, count: number) {
    return this.prisma.$queryRaw<{ size: string; sold: number }[]>`
      SELECT l."size", SUM(l."qty")::int AS "sold"
      FROM "OrderLine" l JOIN "Order" o ON o."id" = l."orderId"
      WHERE ${placedIn(period)} AND ${IS_SALE}
      GROUP BY 1 ORDER BY "sold" DESC, 1 LIMIT ${count}`;
  }

  /** Sales of each day that had any. */
  async salesByDay(period: Period): Promise<Map<string, number>> {
    const days = await this.prisma.$queryRaw<{ day: string; total: number }[]>`
      SELECT to_char(o."placedAt" + interval '6 hours', 'YYYY-MM-DD') AS "day",
             SUM(o."total")::float8 AS "total"
      FROM "Order" o WHERE ${placedIn(period)} AND ${IS_SALE}
      GROUP BY 1`;
    return new Map(days.map(({ day, total }) => [day, total]));
  }

  /** The products sold most, by pieces, under the name of their latest order. */
  topProducts(period: Period, count: number) {
    return this.prisma.$queryRaw<{ id: string; name: string; sold: number }[]>`
      SELECT l."productId" AS "id",
             (array_agg(l."name" ORDER BY o."placedAt" DESC))[1] AS "name",
             SUM(l."qty")::int AS "sold"
      FROM "OrderLine" l JOIN "Order" o ON o."id" = l."orderId"
      WHERE ${placedIn(period)} AND ${IS_SALE}
      GROUP BY l."productId"
      ORDER BY "sold" DESC, l."productId"
      LIMIT ${count}`;
  }
}
