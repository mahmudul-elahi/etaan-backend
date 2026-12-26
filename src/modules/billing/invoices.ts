import { nextNumber } from '../../core/database/one-at-a-time.js';
import { dhakaDay } from '../../core/time/dhaka-day.js';
import type { Order, Prisma } from '../../generated/prisma/client.js';
import type { Settings } from '../content/content.schemas.js';

/** VAT is inside the price. Rounded to whole taka. */
export const vatIn = (total: number, percent: number | null) =>
  percent === null
    ? null
    : Math.round((total * percent) / (100 + percent) / 100) * 100;

/**
 * The invoice an order gets when it is confirmed. The counter's row stays locked until the
 * transaction ends, and a transaction that fails gives its number back: that is why there are no
 * gaps. The shop's BIN and VAT rate are copied, so a later change of the settings changes no invoice.
 */
export async function invoiceFor(
  tx: Prisma.TransactionClient,
  order: Pick<Order, 'invoiceNumber' | 'total'>,
  { bin, vatPercent }: Settings['invoice'],
  now: Date,
) {
  if (order.invoiceNumber) return {};
  const year = dhakaDay(now).slice(0, 4);
  const number = await nextNumber(tx, `invoice-${year}`);
  return {
    invoiceNumber: `INV-${year}-${String(number).padStart(5, '0')}`,
    invoicedAt: now,
    invoiceBin: bin || null,
    vatPercent,
    vatAmount: vatIn(order.total, vatPercent),
  };
}
