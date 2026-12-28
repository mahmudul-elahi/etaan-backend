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
  productId: string;
  /** Its category and those above it: `pathsOf`. */
  categories: string[];
}

export const subtotalOf = (lines: Pick<PricedLine, 'price' | 'qty'>[]) =>
  lines.reduce((sum, { price, qty }) => sum + price * qty, 0);

/** What a code is for, beside its own row. */
export const scopeRows = {
  products: { select: { productId: true } },
  categories: { select: { categoryPath: true } },
} satisfies Prisma.DiscountInclude;

/** A code with what it is for. */
export type Code = Prisma.DiscountGetPayload<{ include: typeof scopeRows }>;

type Scope = Pick<Code, 'scope' | 'products' | 'categories'>;

/** Whether the code is for this item, on sale or not. */
export function isFor(
  { scope, products, categories }: Scope,
  line: Pick<PricedLine, 'productId' | 'categories'>,
): boolean {
  switch (scope) {
    case 'all':
      return true;
    case 'products':
      return products.some(({ productId }) => productId === line.productId);
    case 'categories':
      return categories.some(({ categoryPath }) =>
        line.categories.includes(categoryPath),
      );
  }
}

/** Whether this item gets the discount. Kept on the order's lines: refunds go by it. */
export const isDiscounted = (
  code: Scope & Pick<Code, 'excludeSaleItems'>,
  line: Pick<PricedLine, 'productId' | 'categories' | 'onSale'>,
): boolean => isFor(code, line) && !(code.excludeSaleItems && line.onSale);

/**
 * What a code takes off the items it is for (`isDiscounted`). Free delivery takes nothing off them.
 */
export function codeAmount(
  rules: Pick<Discount, 'kind' | 'value' | 'maxDiscount'>,
  lines: Pick<PricedLine, 'price' | 'qty'>[],
): number {
  const eligible = subtotalOf(lines);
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
  | { ok: true; discount: Code; amount: number }
  /** Unknown, off, not started, over and used up look the same, so nobody can guess codes. */
  | { ok: false; reason: 'invalid' }
  /** It works, but for nothing that is here. */
  | { ok: false; reason: 'no_match' }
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
    include: scopeRows,
  });
  if (!discount || discountStatus(discount, now) !== 'active') return INVALID;
  const { id, usageLimit, perPhoneLimit, minSpend, scope } = discount;
  if (usageLimit !== null && (await countUses(tx, id)) >= usageLimit)
    return INVALID;
  if (
    perPhoneLimit !== null &&
    phone &&
    (await countUses(tx, id, phone)) >= perPhoneLimit
  )
    return INVALID;
  const discounted = lines.filter((line) => isDiscounted(discount, line));
  if (scope !== 'all' && discounted.length === 0)
    return { ok: false, reason: 'no_match' };
  if (discount.excludeSaleItems && discounted.length === 0) return INVALID;
  // An item on sale that the code is for counts here, also when it gets nothing off.
  const spent = subtotalOf(lines.filter((line) => isFor(discount, line)));
  if (minSpend !== null && spent < minSpend)
    return { ok: false, reason: 'min_spend', minSpend };
  return { ok: true, discount, amount: codeAmount(discount, discounted) };
}
