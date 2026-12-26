import { MAX_AMOUNT } from '../../core/store-api/fields.js';
import { wholeTaka } from '../promotions/discount-rules.js';
import type { BulkChange } from './product.schemas.js';

export interface Prices {
  price: number;
  compareAtPrice: number | null;
}

type PriceChange = Extract<BulkChange, { kind: 'price' | 'sale' | 'endSale' }>;
export const isPriceChange = (change: BulkChange): change is PriceChange =>
  change.kind === 'price' ||
  change.kind === 'sale' ||
  change.kind === 'endSale';

const LEAST = 100;

/**
 * The prices after a change, or the code of why there are none. Everything is rounded down to
 * whole taka.
 */
export function pricesAfter(
  { price, compareAtPrice }: Prices,
  change: PriceChange,
): Prices | string {
  const next = calculate({ price, compareAtPrice }, change);
  if (!next) return 'NO_SALE';
  if (next.price < LEAST) return 'TOO_LOW';
  if (Math.max(next.price, next.compareAtPrice ?? 0) > MAX_AMOUNT)
    return 'TOO_HIGH';
  return next.price === price && next.compareAtPrice === compareAtPrice
    ? 'ALREADY'
    : next;
}

function calculate(
  { price, compareAtPrice }: Prices,
  change: PriceChange,
): Prices | null {
  switch (change.kind) {
    case 'price': {
      const { by, value } = change.step;
      const step = (amount: number) =>
        wholeTaka(
          by === 'percent' ? (amount * (100 + value)) / 100 : amount + value,
        );
      const next = step(price);
      const old = compareAtPrice === null ? null : step(compareAtPrice);
      // Rounded to the same price: then it isn't reduced any more.
      return { price: next, compareAtPrice: old && old > next ? old : null };
    }
    case 'sale': {
      const old = compareAtPrice ?? price;
      return {
        price: wholeTaka((old * (100 - change.percent)) / 100),
        compareAtPrice: old,
      };
    }
    case 'endSale':
      return compareAtPrice === null
        ? null
        : { price: compareAtPrice, compareAtPrice: null };
  }
}
