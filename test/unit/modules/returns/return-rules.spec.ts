import {
  refundableOf,
  type OrderForReturn,
} from '@src/modules/returns/return-rules.js';

type Entry = Parameters<typeof refundableOf>[1];

const line = (id: string, unitPrice: number, qty: number, onSale = false) => ({
  id,
  unitPrice,
  qty,
  onSale,
});
const order = (extra: object) =>
  ({
    paid: 0,
    returns: [],
    discountInfo: null,
    discount: 0,
    ...extra,
  }) as unknown as OrderForReturn;
const entry = (lines: [string, number][], extra: object = {}) =>
  ({
    id: 'this',
    status: 'received',
    refundStatus: null,
    exchangeOrderId: null,
    lines: lines.map(([orderLineId, qty]) => ({ orderLineId, qty })),
    ...extra,
  }) as unknown as Entry;

describe('refundableOf', () => {
  it('shares the discount over the items and rounds down to whole taka', () => {
    const sold = order({
      lines: [line('a', 99_900, 1), line('b', 50_000, 1)],
      discount: 10_000,
      total: 145_900,
    });
    // 999 × (1 - 100/1499) = 932.35…
    expect(refundableOf(sold, entry([['a', 1]]))).toBe(93_200);
    expect(
      refundableOf(
        sold,
        entry([
          ['a', 1],
          ['b', 1],
        ]),
      ),
    ).toBe(139_900);
  });

  it('gives the whole discount to the items the code was for', () => {
    const sold = order({
      lines: [line('a', 100_000, 1), line('sale', 100_000, 1, true)],
      discount: 20_000,
      discountInfo: { excludeSaleItems: true },
      total: 186_000,
    });
    expect(refundableOf(sold, entry([['a', 1]]))).toBe(80_000);
    // Exchange only.
    expect(refundableOf(sold, entry([['sale', 1]]))).toBe(0);
  });

  it('never pays more than the total with all refunds together', () => {
    const sold = order({
      lines: [line('a', 100_000, 2)],
      total: 150_000,
      returns: [
        {
          id: 'one',
          status: 'done',
          refundStatus: 'paid',
          refundAmount: 100_000,
        },
        {
          id: 'no',
          status: 'received',
          refundStatus: 'rejected',
          refundAmount: 9,
        },
      ],
    });
    expect(refundableOf(sold, entry([['a', 1]]))).toBe(50_000);
  });

  it('gives a whole advance back, once', () => {
    const cancelled = order({ lines: [line('a', 100_000, 1)], paid: 30_000 });
    expect(refundableOf(cancelled, entry([]))).toBe(30_000);
    expect(refundableOf(cancelled, entry([], { refundStatus: 'paid' }))).toBe(
      0,
    );
  });
});
