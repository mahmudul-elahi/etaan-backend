import { randomInt } from 'node:crypto';
import { newId } from '../../core/store-api/new-id.js';
import type { Order, Prisma } from '../../generated/prisma/client.js';
import type { PayMethod, RefundMethod } from '../../generated/prisma/enums.js';
import { notify } from '../notifications/notify.js';

type Tx = Prisma.TransactionClient;

export async function freeReturnNumber(tx: Tx): Promise<string> {
  for (;;) {
    const digits = String(randomInt(0, 100_000_000)).padStart(8, '0');
    const number = `RT-${digits}`;
    if ((await tx.returnCase.count({ where: { number } })) === 0) return number;
  }
}

/** The way back is the way it came, where refunds can go that way. */
const REFUND_BY: Partial<Record<PayMethod, RefundMethod>> = {
  bkash: 'bkash',
  nagad: 'nagad',
};

/**
 * An order that was paid in advance is cancelled: the money has to go back. A case without items,
 * already waiting for approval.
 */
export async function openAdvanceRefund(
  tx: Tx,
  order: Order,
  by: string,
): Promise<void> {
  if (order.paid <= 0) return;
  const last = await tx.payment.findFirst({
    where: { orderId: order.id, direction: 'in' },
    orderBy: { at: 'desc' },
  });
  const { id, number } = await tx.returnCase.create({
    data: {
      id: newId('rtn'),
      number: await freeReturnNumber(tx),
      orderId: order.id,
      kind: 'return',
      status: 'refunding',
      note: 'It was paid in advance, and the order was cancelled or came back.',
      refundAmount: order.paid,
      refundMethod: (last && REFUND_BY[last.method]) ?? 'cash',
      refundStatus: 'requested',
      refundRequestedBy: by,
    },
  });
  await notify(tx, { kind: 'refund', targetId: id, label: number });
}
