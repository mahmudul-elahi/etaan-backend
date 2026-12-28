import {
  paidForItems,
  refundableOf,
  splitRefund,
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

  it('goes by what the code was for when they ordered', () => {
    const sold = order({
      lines: [
        { ...line('shirt', 100_000, 1), discounted: true },
        { ...line('polo', 50_000, 1), discounted: false },
      ],
      discount: 30_000,
      // Changed since: it says nothing about this order.
      discountInfo: { excludeSaleItems: true },
      total: 128_000,
    });
    expect(refundableOf(sold, entry([['shirt', 1]]))).toBe(70_000);
    expect(refundableOf(sold, entry([['polo', 1]]))).toBe(50_000);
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

describe('splitRefund', () => {
  it('goes by what was paid, and the last item takes the rounding', () => {
    // 100 × 999/1499 = 66.64…
    expect(splitRefund(10_000, [99_900, 50_000])).toEqual([6_600, 3_400]);
    expect(splitRefund(10_000, [1, 1, 1])).toEqual([3_300, 3_300, 3_400]);
  });

  it('leaves out items no refund is for, also when they are last', () => {
    const sold = order({
      lines: [
        line('a', 60_000, 1),
        line('b', 40_000, 1),
        line('sale', 90_000, 1, true),
      ],
      discount: 10_000,
      discountInfo: { excludeSaleItems: true },
    });
    const items = ['a', 'b', 'sale'].map((orderLineId) => ({
      orderLineId,
      qty: 1,
    }));
    const paid = paidForItems(sold, items);
    expect(paid).toEqual([54_000, 36_000, 0]);
    expect(splitRefund(77_700, paid)).toEqual([46_600, 31_100, 0]);
  });

  it('always adds up to the refund', () => {
    expect(splitRefund(50_000, [0, 0])).toEqual([0, 50_000]);
    expect(splitRefund(50_000, [])).toEqual([]);
  });
});
