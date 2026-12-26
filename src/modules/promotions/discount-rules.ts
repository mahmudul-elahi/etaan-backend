import type { Discount, Prisma } from '../../generated/prisma/client.js';

type Tx = Prisma.TransactionClient;

/** Down to whole taka: never more than was promised. */
export const wholeTaka = (poisha: number) => Math.floor(poisha / 100) * 100;

/** A line as the price rules see it. */
export interface PricedLine {
  price: number;
  qty: number;
  /** Reduced, or in a flash sale. */
  onSale: boolean;
}

export const subtotalOf = (lines: PricedLine[]) =>
  lines.reduce((sum, { price, qty }) => sum + price * qty, 0);

type Rules = Pick<
  Discount,
  'kind' | 'value' | 'maxDiscount' | 'excludeSaleItems'
>;

/** What a code takes off the items. Free delivery takes nothing off them. */
export function codeAmount(rules: Rules, lines: PricedLine[]): number {
  const eligible = subtotalOf(
    rules.excludeSaleItems ? lines.filter(({ onSale }) => !onSale) : lines,
  );
  switch (rules.kind) {
    case 'percent':
      return Math.min(
        wholeTaka((eligible * rules.value) / 100),
        rules.maxDiscount ?? Infinity,
      );
    case 'amount':
      return Math.min(rules.value, eligible);
    case 'free_delivery':
      return 0;
  }
}

export type DiscountStatus = 'scheduled' | 'active' | 'ended' | 'off';

export function discountStatus(
  {
    active,
    startsAt,
    endsAt,
  }: Pick<Discount, 'active' | 'startsAt' | 'endsAt'>,
  now: Date,
): DiscountStatus {
  if (endsAt && endsAt <= now) return 'ended';
  if (!active) return 'off';
  return startsAt > now ? 'scheduled' : 'active';
}

/** Orders that used it. A cancelled one gives its use back. */
export const countUses = (tx: Tx, discountId: string, phone?: string) =>
  tx.order.count({
    where: {
      discountId,
      status: { not: 'cancelled' },
      ...(phone && { phone }),
    },
  });

/** A code as people type it: capitals don't matter. */
export const normalCode = (code: string) => code.trim().toUpperCase();

export type CodeCheck =
  | { ok: true; discount: Discount; amount: number }
  /** Unknown, off, not started, over and used up look the same, so nobody can guess codes. */
  | { ok: false; reason: 'invalid' }
  | { ok: false; reason: 'min_spend'; minSpend: number };

const INVALID = { ok: false, reason: 'invalid' } as const;

/** Whether this code works for these lines now, and what it takes off. */
export async function checkCode(
  tx: Tx,
  code: string,
  lines: PricedLine[],
  { phone, now }: { phone: string | null; now: Date },
): Promise<CodeCheck> {
  const discount = await tx.discount.findFirst({
    where: { code: normalCode(code), deletedAt: null },
  });
  if (!discount || discountStatus(discount, now) !== 'active') return INVALID;
  const { id, usageLimit, perPhoneLimit, minSpend, excludeSaleItems } =
    discount;
  if (usageLimit !== null && (await countUses(tx, id)) >= usageLimit)
    return INVALID;
  if (
    perPhoneLimit !== null &&
    phone &&
    (await countUses(tx, id, phone)) >= perPhoneLimit
  )
    return INVALID;
  if (excludeSaleItems && lines.every(({ onSale }) => onSale)) return INVALID;
  if (minSpend !== null && subtotalOf(lines) < minSpend)
    return { ok: false, reason: 'min_spend', minSpend };
  return { ok: true, discount, amount: codeAmount(discount, lines) };
}
