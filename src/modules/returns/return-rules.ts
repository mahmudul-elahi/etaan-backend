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
  const items = sumOf(paidForItems(order, lines));
  // A hair less than a whole Taka is a rounding error of the share, not a cut.
  return Math.max(0, Math.min(wholeTaka(items + 0.001), order.total - others));
}

/**
 * What the customer paid for each of these returned items, after the order's discount. Nothing for
 * those bought at a sale price: they are exchange only, so no refund is for them.
 */
export function paidForItems(
  order: Pick<OrderForReturn, 'lines' | 'discount' | 'discountInfo'>,
  items: Pick<ReturnLine, 'orderLineId' | 'qty'>[],
): number[] {
  // Kept with the order: staff may have made something else of the code since. An older order
  // doesn't have it, but its code was for the whole shop, with or without what was on sale.
  const isDiscounted = ({ discounted, onSale }: OrderLine) =>
    discounted ?? !(onSale && order.discountInfo?.excludeSaleItems);
  const base = priceOf(order.lines.filter(isDiscounted));
  const share = base > 0 ? Math.min(1, order.discount / base) : 0;
  return items.map(({ orderLineId, qty }) => {
    const line = order.lines.find((entry) => entry.id === orderLineId);
    if (!line || line.onSale) return 0;
    return line.unitPrice * qty * (isDiscounted(line) ? 1 - share : 1);
  });
}

/**
 * One refund over the items of its case, by what was paid for each: whole Taka, and the last item
 * that was paid for takes the rest, so the parts always add up to the refund.
 */
export function splitRefund(amount: number, paid: number[]): number[] {
  const total = sumOf(paid);
  const lastPaid = paid.findLastIndex((each) => each > 0);
  const last = lastPaid < 0 ? paid.length - 1 : lastPaid;
  const parts = paid.map((each, index) =>
    index === last || total <= 0
      ? 0
      : wholeTaka((amount * each) / total + 0.001),
  );
  const rest = amount - sumOf(parts);
  return parts.map((part, index) => (index === last ? rest : part));
}

const sumOf = (amounts: number[]) =>
  amounts.reduce((sum, each) => sum + each, 0);

const priceOf = (lines: Pick<OrderLine, 'unitPrice' | 'qty'>[]) =>
  lines.reduce((sum, { unitPrice, qty }) => sum + unitPrice * qty, 0);
