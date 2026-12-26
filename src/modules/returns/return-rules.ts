import { DAY } from '../../core/time/dhaka-day.js';
import type {
  Discount,
  Order,
  OrderLine,
  ReturnCase,
  ReturnLine,
} from '../../generated/prisma/client.js';
import { wholeTaka } from '../promotions/discount-rules.js';

/** How long after the delivery something may come back. */
const RETURN_WITHIN = 7 * DAY;

type Lines = { lines: ReturnLine[] };
export type OrderForReturn = Order & {
  lines: OrderLine[];
  returns: (ReturnCase & Lines)[];
  discountInfo: Pick<Discount, 'excludeSaleItems'> | null;
};

/** The last moment to open a case; null while the parcel isn't delivered. */
export const returnUntil = ({
  status,
  deliveredAt,
  placedAt,
}: Pick<Order, 'status' | 'deliveredAt' | 'placedAt'>): Date | null =>
  status === 'delivered'
    ? new Date((deliveredAt ?? placedAt).getTime() + RETURN_WITHIN)
    : null;

/** How many of each line no other case has. */
export function returnableLines({
  lines,
  returns,
}: Pick<OrderForReturn, 'lines' | 'returns'>) {
  const taken = returns
    .filter(({ status }) => status !== 'cancelled')
    .flatMap((entry) => entry.lines);
  return lines.map(({ id, qty, onSale }) => ({
    lineId: id,
    qty:
      qty -
      taken
        .filter(({ orderLineId }) => orderLineId === id)
        .reduce((sum, line) => sum + line.qty, 0),
    exchangeOnly: onSale,
  }));
}

/**
 * The most that may be paid back for a case: what the customer paid for its items after the
 * discount, down to whole Taka, and with all other refunds never more than the order's total.
 * Items bought at a sale price are exchange only. An order paid in advance that never reached
 * the customer goes back whole.
 */
export function refundableOf(
  order: OrderForReturn,
  { id, status, refundStatus, lines, exchangeOrderId }: ReturnCase & Lines,
): number {
  if (status === 'cancelled' || refundStatus === 'paid' || exchangeOrderId)
    return 0;
  if (lines.length === 0) return Math.max(0, order.paid);
  const others = order.returns
    .filter(
      (entry) =>
        entry.id !== id &&
        entry.status !== 'cancelled' &&
        entry.refundStatus !== null &&
        entry.refundStatus !== 'rejected',
    )
    .reduce((sum, entry) => sum + (entry.refundAmount ?? 0), 0);
  // Who has the discount: a code may leave sale items out.
  const discounted = order.lines.filter(
    ({ onSale }) => !onSale || !order.discountInfo?.excludeSaleItems,
  );
  const base = priceOf(discounted);
  const share = base > 0 ? Math.min(1, order.discount / base) : 0;
  const items = lines.reduce((sum, { orderLineId, qty }) => {
    const line = order.lines.find((entry) => entry.id === orderLineId);
    if (!line || line.onSale) return sum;
    return sum + line.unitPrice * qty * (1 - share);
  }, 0);
  // A hair less than a whole Taka is a rounding error of the share, not a cut.
  return Math.max(0, Math.min(wholeTaka(items + 0.001), order.total - others));
}

const priceOf = (lines: Pick<OrderLine, 'unitPrice' | 'qty'>[]) =>
  lines.reduce((sum, { unitPrice, qty }) => sum + unitPrice * qty, 0);
