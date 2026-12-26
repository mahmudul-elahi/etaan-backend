import type {
  DeliveryStatus,
  MoneyStatus,
} from '../../generated/prisma/enums.js';

interface Amounts {
  total: number;
  /** What came in less what went back. */
  paid: number;
  /** Refunds paid out: the order was paid all the same. */
  refunded?: number;
}

/** What nobody has paid yet, wherever the parcel is. A refund doesn't open it again. */
export const stillOpen = ({ total, paid, refunded = 0 }: Amounts) =>
  Math.max(0, total - paid - refunded);

/**
 * Where the money of an order is, from where its parcel is and what is on record as paid. After
 * the delivery the courier has the rest, until a payout or a payment says that the shop has it.
 */
export function moneyOf(status: DeliveryStatus, amounts: Amounts): MoneyStatus {
  if (status === 'cancelled' || status === 'returned') return 'nothing_due';
  const isPaid = stillOpen(amounts) === 0;
  if (status === 'delivered') return isPaid ? 'settled' : 'collected';
  return isPaid ? 'prepaid' : 'due';
}

/** What the courier takes at the door. */
export const toCollect = (order: Amounts & { money: MoneyStatus }) =>
  order.money === 'due' ? stillOpen(order) : 0;
