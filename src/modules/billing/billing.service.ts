import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service.js';
import {
  listOf,
  rowsOf,
  sortOf,
  within,
} from '../../core/store-api/list-query.js';
import {
  conflict,
  notFound,
  refused,
  versionConflict,
} from '../../core/store-api/store-error.js';
import { DAY } from '../../core/time/dhaka-day.js';
import type { Payment, Prisma } from '../../generated/prisma/client.js';
import { money } from '../catalog/product-facts.js';
import {
  AdminOrdersService,
  lockOrder,
} from '../orders/admin-orders.service.js';
import { stillOpen } from '../orders/order-money.js';
import { toPayment } from '../orders/order-views.js';
import { AuditService } from '../staff/audit.service.js';
import type { SignedInStaff } from '../staff/staff.guard.js';
import {
  MAX_PAYMENTS_EXPORT,
  type InvoiceList,
  type PaymentFilters,
  type PaymentInput,
  type PaymentList,
  type Reversal,
} from './billing.schemas.js';
import { recordPayment } from './payments.js';

const ADVANCES_SINCE = 30 * DAY;

const withOrder = {
  order: { select: { id: true, number: true } },
} satisfies Prisma.PaymentInclude;

const orderClosed = () =>
  conflict('ORDER_CLOSED', 'This order was cancelled or came back.');

/** Money staff write down. Nothing here takes or sends any, and nothing is ever changed. */
@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: AdminOrdersService,
    private readonly audit: AuditService,
  ) {}

  async addPayment(
    orderId: string,
    { version, reference, note, ...payment }: PaymentInput,
    staff: SignedInStaff,
  ) {
    await this.prisma.$transaction(async (tx) => {
      const order = await lockOrder(tx, orderId);
      if (order.version !== version) throw versionConflict('order');
      if (order.money === 'nothing_due') throw orderClosed();
      const open = stillOpen(order);
      if (payment.amount > open)
        throw refused('TOO_MUCH', 'More than is still open.', {
          open: money(open),
        });
      await recordPayment(tx, order, {
        direction: 'in',
        ...payment,
        reference: reference || null,
        note: note || null,
        by: staff.staff.name,
      });
      await this.audit.write(tx, staff, {
        action: 'created',
        entity: {
          type: 'payment',
          id: orderId,
          label: `Order ${order.number}`,
        },
        changes: [
          { field: 'method', before: null, after: payment.method },
          { field: 'amount', before: null, after: String(payment.amount) },
        ],
      });
    });
    return this.orders.one(orderId, staff);
  }

  /** A second entry the other way. What a payout or a refund wrote is part of that. */
  async reverse(
    orderId: string,
    paymentId: string,
    { reason, version }: Reversal,
    staff: SignedInStaff,
  ) {
    await this.prisma.$transaction(async (tx) => {
      const order = await lockOrder(tx, orderId);
      if (order.version !== version) throw versionConflict('order');
      const payment = await tx.payment.findFirst({
        where: { id: paymentId, orderId },
      });
      if (!payment) throw notFound('This payment does not exist.');
      if (await tx.payment.count({ where: { reversalOf: paymentId } }))
        throw conflict('ALREADY_REVERSED', 'It was taken back already.');
      if (payment.reversalOf || payment.payoutId || payment.returnId)
        throw conflict(
          'NOT_REVERSIBLE',
          'Only a payment staff wrote down can be taken back.',
        );
      if (order.money === 'nothing_due') throw orderClosed();
      await recordPayment(tx, order, {
        direction: payment.direction === 'in' ? 'out' : 'in',
        method: payment.method,
        amount: payment.amount,
        reference: payment.reference,
        note: reason,
        by: staff.staff.name,
        reversalOf: paymentId,
      });
      await this.audit.write(tx, staff, {
        action: 'updated',
        entity: {
          type: 'payment',
          id: orderId,
          label: `Order ${order.number}`,
        },
        changes: [
          { field: 'reversed', before: String(payment.amount), after: null },
          { field: 'reason', before: null, after: reason },
        ],
      });
    });
    return this.orders.one(orderId, staff);
  }

  async payments({ page, pageSize, ...filters }: PaymentList) {
    const where = whereOf(filters);
    const [payments, total] = await Promise.all([
      this.prisma.payment.findMany({
        where,
        include: withOrder,
        orderBy: orderOf(filters.sort),
        ...rowsOf({ page, pageSize }),
      }),
      this.prisma.payment.count({ where }),
    ]);
    return listOf(payments.map(toRow), total, { page, pageSize });
  }

  async exportPayments(filters: PaymentFilters, staff: SignedInStaff) {
    const payments = await this.prisma.payment.findMany({
      where: whereOf(filters),
      include: withOrder,
      orderBy: orderOf(filters.sort),
      take: MAX_PAYMENTS_EXPORT,
    });
    await this.audit.write(this.prisma, staff, {
      action: 'exported',
      entity: {
        type: 'payment',
        id: 'export',
        label: `${payments.length} payments`,
      },
    });
    return { items: payments.map(toRow) };
  }

  async invoices({ q, sort, page, pageSize, ...days }: InvoiceList) {
    const where: Prisma.OrderWhereInput = {
      invoiceNumber: { not: null },
      invoicedAt: within(days),
      ...(q && {
        OR: [
          { invoiceNumber: { contains: q.toUpperCase() } },
          { number: { contains: q.toUpperCase() } },
          { name: { contains: q, mode: 'insensitive' } },
        ],
      }),
    };
    const { field, order } = sortOf(sort ?? '-issuedAt');
    const column = {
      number: 'invoiceNumber',
      issuedAt: 'invoicedAt',
      total: 'total',
    } as const;
    const [orders, total] = await Promise.all([
      this.prisma.order.findMany({
        where,
        orderBy: [{ [column[field]]: order }, { invoiceNumber: order }],
        ...rowsOf({ page, pageSize }),
      }),
      this.prisma.order.count({ where }),
    ]);
    return listOf(
      orders.map((row) => ({
        number: row.invoiceNumber,
        issuedAt: row.invoicedAt?.toISOString() ?? null,
        order: { id: row.id, number: row.number },
        customer: row.name,
        total: money(row.total),
        vat: row.vatAmount === null ? null : money(row.vatAmount),
      })),
      total,
      { page, pageSize },
    );
  }

  /** Where the shop's money is now, and what came in before the parcel in the last 30 days. */
  async summary() {
    const [due, couriers, advances, refunds] = await Promise.all([
      this.prisma.order.aggregate({
        where: { money: 'due' },
        _sum: { total: true, paid: true },
      }),
      this.prisma.$queryRaw<
        {
          courier: string | null;
          name: string | null;
          parcels: number;
          amount: number;
          oldestAt: Date;
        }[]
      >`
        SELECT o."courier", c."name", COUNT(*)::int AS "parcels",
               SUM(o."total" - o."paid" - o."refunded")::float8 AS "amount",
               MIN(COALESCE(o."deliveredAt", o."placedAt")) AS "oldestAt"
        FROM "Order" o LEFT JOIN "Courier" c ON c."id" = o."courier"
        WHERE o."money" = 'collected'
        GROUP BY o."courier", c."name" ORDER BY "amount" DESC`,
      this.prisma.$queryRaw<{ amount: number }[]>`
        SELECT COALESCE(SUM(p."amount"), 0)::float8 AS "amount"
        FROM "Payment" p JOIN "Order" o ON o."id" = p."orderId"
        WHERE p."direction" = 'in' AND p."method" <> 'courier'
          AND p."reversalOf" IS NULL
          AND NOT EXISTS (SELECT 1 FROM "Payment" r WHERE r."reversalOf" = p."id")
          AND p."at" >= (${new Date(Date.now() - ADVANCES_SINCE).toISOString()}::timestamptz AT TIME ZONE 'UTC')
          AND (o."deliveredAt" IS NULL OR p."at" < o."deliveredAt")`,
      this.prisma.returnCase.aggregate({
        where: {
          refundStatus: { in: ['requested', 'approved'] },
          status: 'refunding',
        },
        _sum: { refundAmount: true },
      }),
    ]);
    return {
      toCollect: money((due._sum.total ?? 0) - (due._sum.paid ?? 0)),
      withCouriers: money(
        couriers.reduce((sum, { amount }) => sum + amount, 0),
      ),
      advances: money(advances[0]?.amount ?? 0),
      refundsDue: money(refunds._sum.refundAmount ?? 0),
      couriers: couriers.map(({ courier, name, ...row }) => ({
        courier: courier ?? 'other',
        name: name ?? 'Other',
        parcels: row.parcels,
        amount: money(row.amount),
        oldestAt: row.oldestAt.toISOString(),
      })),
    };
  }
}

const toRow = ({
  order,
  ...payment
}: Payment & { order: { id: string; number: string } | null }) => ({
  ...toPayment(payment),
  order,
});

const whereOf = ({
  q,
  method,
  direction,
  ...days
}: PaymentFilters): Prisma.PaymentWhereInput => ({
  method,
  direction,
  at: within(days),
  ...(q && {
    OR: [
      { reference: { contains: q, mode: 'insensitive' } },
      { order: { number: { contains: q.toUpperCase() } } },
    ],
  }),
});

function orderOf(
  sort: PaymentFilters['sort'],
): Prisma.PaymentOrderByWithRelationInput[] {
  const { field, order } = sortOf(sort ?? '-at');
  return [{ [field]: order }, { at: 'desc' }, { id: 'desc' }];
}
