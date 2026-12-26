import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service.js';
import { addDays, startOfDhakaDay } from '../../core/time/dhaka-day.js';
import { Prisma } from '../../generated/prisma/client.js';
import {
  IS_SALE,
  placedIn,
  utc,
  type Period,
} from '../orders/order-stats.service.js';

/** The Bangladesh day of a UTC column. */
const dayOf = (column: Prisma.Sql) =>
  Prisma.sql`to_char(${column} + interval '6 hours', 'YYYY-MM-DD')`;

const during = (column: Prisma.Sql, { from, to }: Period) =>
  Prisma.sql`${column} >= ${utc(startOfDhakaDay(from))} AND ${column} < ${utc(startOfDhakaDay(addDays(to, 1)))}`;

const sale = (amount: Prisma.Sql) =>
  Prisma.sql`COALESCE(SUM(${amount}) FILTER (WHERE ${IS_SALE}), 0)::float8`;

/** What nobody has paid yet of an order. */
const OPEN = Prisma.sql`(o."total" - o."paid" - o."refunded")`;

/** What one colour and size brought in. */
export interface SoldLine {
  productId: string;
  colour: string;
  size: string;
  name: string;
  colourName: string;
  items: number;
  /** After the order's discount, shared over its items by price. */
  sales: number;
  /** Null: the shop doesn't know what any of them cost. */
  cost: number | null;
}

/** The numbers reports are made of. Orders count on the day they were placed. */
@Injectable()
export class ReportFigures {
  constructor(private readonly prisma: PrismaService) {}

  ordersByDay(period: Period) {
    return this.prisma.$queryRaw<
      { day: string; orders: number; sales: number; discount: number }[]
    >`
      SELECT ${dayOf(Prisma.sql`o."placedAt"`)} AS "day",
             COUNT(*)::int AS "orders",
             ${sale(Prisma.sql`o."total"`)} AS "sales",
             ${sale(Prisma.sql`o."discount" + o."deliverySaved"`)} AS "discount"
      FROM "Order" o WHERE ${placedIn(period)} GROUP BY 1`;
  }

  /** Pieces sold each day, and what they cost the shop. */
  itemsByDay(period: Period) {
    return this.prisma.$queryRaw<
      { day: string; items: number; cost: number }[]
    >`
      SELECT ${dayOf(Prisma.sql`o."placedAt"`)} AS "day",
             SUM(l."qty")::int AS "items",
             COALESCE(SUM(l."cost"::float8 * l."qty"), 0)::float8 AS "cost"
      FROM "OrderLine" l JOIN "Order" o ON o."id" = l."orderId"
      WHERE ${placedIn(period)} AND ${IS_SALE} GROUP BY 1`;
  }

  /** On the day the money was sent, whenever the order was placed. */
  refundsByDay(period: Period) {
    const at = Prisma.sql`p."at"`;
    return this.prisma.$queryRaw<{ day: string; refunds: number }[]>`
      SELECT ${dayOf(at)} AS "day", SUM(p."amount")::float8 AS "refunds"
      FROM "Payment" p
      WHERE p."returnId" IS NOT NULL AND ${during(at, period)} GROUP BY 1`;
  }

  expensesByDay({ from, to }: Period) {
    return this.prisma.$queryRaw<{ day: string; expenses: number }[]>`
      SELECT e."day", SUM(e."amount")::float8 AS "expenses" FROM "Expense" e
      WHERE e."deletedAt" IS NULL AND e."day" >= ${from} AND e."day" <= ${to}
      GROUP BY e."day"`;
  }

  /**
   * What the couriers charged for the parcels of that day's orders, those that came back included:
   * the fee of the payout, else the one the courier has now.
   */
  feesByDay(period: Period) {
    return this.prisma.$queryRaw<{ day: string; fees: number }[]>`
      SELECT ${dayOf(Prisma.sql`o."placedAt"`)} AS "day",
             SUM(COALESCE(y."fee", CASE WHEN o."zone" = 'inside_dhaka'
               THEN c."feeInside" ELSE c."feeOutside" END))::float8 AS "fees"
      FROM "Order" o JOIN "Courier" c ON c."id" = o."courier"
        LEFT JOIN "PayoutParcel" y ON y."orderId" = o."id"
      WHERE ${placedIn(period)} AND o."shippedAt" IS NOT NULL GROUP BY 1`;
  }

  soldLines(period: Period) {
    return this.prisma.$queryRaw<SoldLine[]>`
      SELECT l."productId", l."colour", l."size",
             (array_agg(l."name" ORDER BY o."placedAt" DESC))[1] AS "name",
             (array_agg(l."colourName" ORDER BY o."placedAt" DESC))[1] AS "colourName",
             SUM(l."qty")::int AS "items",
             SUM(l."unitPrice"::float8 * l."qty"
               * (1 - o."discount"::float8 / GREATEST(o."subtotal", 1)))::float8 AS "sales",
             SUM(l."cost"::float8 * l."qty")::float8 AS "cost"
      FROM "OrderLine" l JOIN "Order" o ON o."id" = l."orderId"
      WHERE ${placedIn(period)} AND ${IS_SALE}
      GROUP BY l."productId", l."colour", l."size"`;
  }

  async deliveryFees(period: Period): Promise<number> {
    const [row] = await this.prisma.$queryRaw<{ sales: number }[]>`
      SELECT ${sale(Prisma.sql`o."deliveryFee"`)} AS "sales"
      FROM "Order" o WHERE ${placedIn(period)}`;
    return row?.sales ?? 0;
  }

  byDistrict(period: Period) {
    return this.prisma.$queryRaw<
      {
        district: string;
        orders: number;
        sales: number;
        failed: number;
        returned: number;
      }[]
    >`
      SELECT o."districtCode" AS "district", COUNT(*)::int AS "orders",
             ${sale(Prisma.sql`o."total"`)} AS "sales",
             COUNT(*) FILTER (WHERE o."status" = 'delivery_failed')::int AS "failed",
             COUNT(*) FILTER (WHERE o."status" = 'returned')::int AS "returned"
      FROM "Order" o WHERE ${placedIn(period)} GROUP BY 1`;
  }

  /** Parcels of the orders of these days. A parcel that came back counts as failed. */
  byCourier(period: Period) {
    return this.prisma.$queryRaw<
      {
        courier: string;
        name: string;
        parcels: number;
        delivered: number;
        failed: number;
        due: number;
        collected: number;
        settled: number;
      }[]
    >`
      SELECT o."courier", c."name", COUNT(*)::int AS "parcels",
             COUNT(*) FILTER (WHERE o."status" = 'delivered')::int AS "delivered",
             COUNT(*) FILTER (WHERE o."status" IN ('delivery_failed', 'returned'))::int AS "failed",
             COALESCE(SUM(${OPEN}) FILTER (WHERE o."money" = 'due'), 0)::float8 AS "due",
             COALESCE(SUM(${OPEN}) FILTER (WHERE o."money" = 'collected'), 0)::float8 AS "collected",
             COALESCE(SUM(o."total") FILTER (WHERE o."money" = 'settled'), 0)::float8 AS "settled"
      FROM "Order" o JOIN "Courier" c ON c."id" = o."courier"
      WHERE ${placedIn(period)} AND o."shippedAt" IS NOT NULL
      GROUP BY o."courier", c."name"`;
  }
}
