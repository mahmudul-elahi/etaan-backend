import { pricesAfter } from '@src/modules/catalog-admin/price-changes.js';

const usual = { price: 199_000, compareAtPrice: null };
const reduced = { price: 150_000, compareAtPrice: 200_000 };
const byPercent = (value: number) =>
  ({ kind: 'price', step: { by: 'percent', value } }) as const;

describe('pricesAfter', () => {
  it('rounds down to whole taka', () => {
    expect(pricesAfter(usual, { kind: 'sale', percent: 15 })).toEqual({
      price: 169_100, // 1,691.50
      compareAtPrice: 199_000,
    });
    expect(pricesAfter(usual, byPercent(-7))).toEqual({
      price: 185_000, // 1,850.70
      compareAtPrice: null,
    });
  });

  it('moves the old price by the same step', () => {
    expect(pricesAfter(reduced, byPercent(10))).toEqual({
      price: 165_000,
      compareAtPrice: 220_000,
    });
    expect(
      pricesAfter(reduced, {
        kind: 'price',
        step: { by: 'amount', value: -50_000 },
      }),
    ).toEqual({ price: 100_000, compareAtPrice: 150_000 });
  });

  it('takes a sale off the old price when there is one, and ends it', () => {
    const sale = pricesAfter(reduced, { kind: 'sale', percent: 50 });
    expect(sale).toEqual({ price: 100_000, compareAtPrice: 200_000 });
    expect(pricesAfter(reduced, { kind: 'endSale' })).toEqual({
      price: 200_000,
      compareAtPrice: null,
    });
  });

  it('says why a product is skipped', () => {
    expect(pricesAfter(usual, { kind: 'endSale' })).toBe('NO_SALE');
    expect(pricesAfter(usual, byPercent(0))).toBe('ALREADY');
    expect(
      pricesAfter(usual, {
        kind: 'price',
        step: { by: 'amount', value: -199_000 },
      }),
    ).toBe('TOO_LOW');
    expect(
      pricesAfter(
        { ...reduced, price: 100_000 },
        { kind: 'sale', percent: 50 },
      ),
    ).toBe('ALREADY');
  });
});
