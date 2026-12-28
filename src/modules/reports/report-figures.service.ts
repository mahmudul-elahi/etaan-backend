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
import { paidForItems, splitRefund } from '../returns/return-rules.js';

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
  /** After the order's discount, shared by price over the items it was for. */
  sales: number;
  /** Null: the shop doesn't know what any of them cost. */
  cost: number | null;
}

/** An amount of one product: refunds sent for it, or what its returned pieces had cost. */
export interface ProductAmount {
  productId: string;
  name: string;
  amount: number;
}

/**
 * The numbers reports are made of. Orders count on the day they were placed, a refund on the day it
 * was sent and a returned item on the day it was received: so a return never changes older days.
 */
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

  /**
   * The refunds that make the profit smaller: those of orders that are in the sales. An advance that
   * was paid back for a cancelled or refused order isn't, because that order isn't in them either.
   */
  profitRefundsByDay(period: Period) {
    const at = Prisma.sql`p."at"`;
    return this.prisma.$queryRaw<{ day: string; refunds: number }[]>`
      SELECT ${dayOf(at)} AS "day", SUM(p."amount")::float8 AS "refunds"
      FROM "Payment" p JOIN "Order" o ON o."id" = p."orderId"
      WHERE p."returnId" IS NOT NULL AND ${during(at, period)} AND ${IS_SALE}
      GROUP BY 1`;
  }

  /** The same refunds, by the products they were for. */
  async profitRefundsByProduct({ from, to }: Period): Promise<ProductAmount[]> {
    const refunds = await this.prisma.payment.findMany({
      where: {
        returnId: { not: null },
        at: { gte: startOfDhakaDay(from), lt: startOfDhakaDay(addDays(to, 1)) },
        order: { money: { not: 'nothing_due' } },
      },
      select: { amount: true, returnId: true },
    });
    const cases = await this.prisma.returnCase.findMany({
      where: { id: { in: refunds.flatMap(({ returnId }) => returnId ?? []) } },
      select: {
        id: true,
        lines: {
          orderBy: { position: 'asc' },
          select: {
            orderLineId: true,
            qty: true,
            orderLine: { select: { productId: true, name: true } },
          },
        },
        order: {
          select: {
            lines: true,
            discount: true,
            discountInfo: { select: { excludeSaleItems: true } },
          },
        },
      },
    });
    const caseOf = new Map(cases.map((entry) => [entry.id, entry]));
    return refunds.flatMap(({ amount, returnId }) => {
      const entry = caseOf.get(returnId ?? '');
      if (!entry) return [];
      const parts = splitRefund(amount, paidForItems(entry.order, entry.lines));
      return entry.lines.map(({ orderLine }, index) => ({
        ...orderLine,
        amount: parts[index] ?? 0,
      }));
    });
  }

  /**
   * What the returned items that are on the shelf again had cost: the cost on their order line, on
   * the day they were received. The stock history says which they are and when that was.
   */
  returnedCost(period: Period) {
    const at = Prisma.sql`s."at"`;
    return this.prisma.$queryRaw<(ProductAmount & { day: string })[]>`
      SELECT ${dayOf(at)} AS "day", l."productId", MAX(l."name") AS "name",
             COALESCE(SUM(l."cost"::float8 * r."qty"), 0)::float8 AS "amount"
      FROM "StockChange" s
        JOIN "ReturnCase" c ON c."number" = s."note" AND c."orderId" = s."orderId"
        JOIN "ReturnLine" r ON r."returnId" = c."id" AND r."restocked"
        JOIN "OrderLine" l ON l."id" = r."orderLineId" AND l."productId" = s."productId"
          AND l."colour" = s."colour" AND l."size" = s."size"
        JOIN "Order" o ON o."id" = c."orderId"
      WHERE s."reason" = 'return' AND ${during(at, period)} AND ${IS_SALE}
      GROUP BY 1, 2`;
  }

  /** What returns take off the profit of these days and give back to it. */
  async returns(period: Period) {
    const [refunds, items] = await Promise.all([
      this.profitRefundsByDay(period),
      this.returnedCost(period),
    ]);
    return {
      refunds: refunds.reduce((sum, row) => sum + row.refunds, 0),
      returnedCost: items.reduce((sum, { amount }) => sum + amount, 0),
    };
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
             SUM(l."unitPrice"::float8 * l."qty" * (1 - CASE WHEN l."discounted" IS FALSE THEN 0
               ELSE o."discount"::float8 / GREATEST(d."price", 1) END))::float8 AS "sales",
             SUM(l."cost"::float8 * l."qty")::float8 AS "cost"
      FROM "OrderLine" l JOIN "Order" o ON o."id" = l."orderId"
        CROSS JOIN LATERAL (
          SELECT COALESCE(SUM(a."unitPrice"::float8 * a."qty") FILTER (WHERE a."discounted"),
                   o."subtotal") AS "price"
          FROM "OrderLine" a WHERE a."orderId" = o."id") d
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
