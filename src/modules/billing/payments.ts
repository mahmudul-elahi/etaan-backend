import type { Order, Prisma } from '../../generated/prisma/client.js';
import type {
  PaymentDirection,
  PayMethod,
} from '../../generated/prisma/enums.js';
import { newId } from '../../core/store-api/new-id.js';
import { moneyOf } from '../orders/order-money.js';

type Tx = Prisma.TransactionClient;

interface NewPayment {
  direction: PaymentDirection;
  method: PayMethod;
  amount: number;
  by: string;
  reference?: string | null;
  note?: string | null;
  reversalOf?: string;
  payoutId?: string;
  /** A refund that was paid. */
  returnId?: string;
}

/**
 * Writes down money and works out where the order's money is now. The order has to be locked. A
 * payment is never changed or deleted: what was wrong gets a second one the other way.
 */
export async function recordPayment(
  tx: Tx,
  order: Order,
  payment: NewPayment,
): Promise<Order> {
  const { direction, amount, returnId } = payment;
  await tx.payment.create({
    data: { id: newId('pay'), orderId: order.id, ...payment },
  });
  const paid = order.paid + (direction === 'in' ? amount : -amount);
  const refunded = order.refunded + (returnId ? amount : 0);
  return tx.order.update({
    where: { id: order.id },
    data: {
      paid,
      refunded,
      money: moneyOf(order.status, { total: order.total, paid, refunded }),
      version: { increment: 1 },
    },
  });
}
