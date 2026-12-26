import { averageCost } from '@src/modules/stock/average-cost.js';

describe('averageCost', () => {
  it('weighs old and new pieces, to whole taka', () => {
    expect(
      averageCost({ qty: 10, cost: 50_000 }, [{ qty: 30, cost: 60_000 }]),
    ).toBe(57_500);
    expect(
      averageCost({ qty: 3, cost: 10_000 }, [{ qty: 4, cost: 10_100 }]),
    ).toBe(10_100);
  });

  it('takes the new cost when the old one is unknown or nothing is left', () => {
    const arrived = [{ qty: 5, cost: 20_000 }];
    expect(averageCost({ qty: 10, cost: null }, arrived)).toBe(20_000);
    expect(averageCost({ qty: 0, cost: 90_000 }, arrived)).toBe(20_000);
  });
});
