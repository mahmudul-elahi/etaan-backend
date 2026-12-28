import { pathsOf } from '@src/modules/catalog/category-tree.js';
import {
  checkCode,
  isDiscounted,
  type Code,
  type PricedLine,
} from '@src/modules/promotions/discount-rules.js';

type Tx = Parameters<typeof checkCode>[0];

const line = (productId: string, extra: Partial<PricedLine> = {}) => ({
  productId,
  price: 100_000,
  qty: 1,
  onSale: false,
  categories: ['men/shirts', 'men/topwear', 'men'],
  ...extra,
});
const code = (extra: object = {}) =>
  ({
    id: 'dsc_1',
    kind: 'percent',
    value: 10,
    maxDiscount: null,
    minSpend: null,
    startsAt: new Date(0),
    endsAt: null,
    active: true,
    usageLimit: null,
    perPhoneLimit: null,
    excludeSaleItems: false,
    scope: 'all',
    products: [],
    categories: [],
    ...extra,
  }) as unknown as Code;
const forProducts = (...ids: string[]) => ({
  scope: 'products',
  products: ids.map((productId) => ({ productId })),
});

const check = (discount: Code, lines: PricedLine[]) =>
  checkCode(
    {
      discount: { findFirst: () => Promise.resolve(discount) },
    } as unknown as Tx,
    'CODE',
    lines,
    { phone: null, now: new Date() },
  );

describe('checkCode', () => {
  it('takes the discount from the items it is for only', async () => {
    const lines = [line('a'), line('b', { price: 300_000 })];
    expect(await check(code(), lines)).toMatchObject({ amount: 40_000 });
    expect(await check(code(forProducts('a')), lines)).toMatchObject({
      amount: 10_000,
    });
    // Once per order, and never more than those items cost.
    const amount = { kind: 'amount', value: 150_000 };
    expect(
      await check(code({ ...amount, ...forProducts('a') }), lines),
    ).toMatchObject({ amount: 100_000 });
    expect(
      await check(code({ ...amount, ...forProducts('a', 'b') }), lines),
    ).toMatchObject({ amount: 150_000 });
  });

  it('counts only the items it is for towards the minimum', async () => {
    const minimum = code({ minSpend: 200_000, ...forProducts('a') });
    expect(
      await check(minimum, [line('a'), line('b', { price: 900_000 })]),
    ).toEqual({ ok: false, reason: 'min_spend', minSpend: 200_000 });
    expect(await check(minimum, [line('a', { qty: 2 })])).toMatchObject({
      amount: 20_000,
    });
  });

  it('says when nothing in the bag is what it is for', async () => {
    expect(await check(code(forProducts('a')), [line('b')])).toEqual({
      ok: false,
      reason: 'no_match',
    });
    // The products it was for are gone: for nothing, not for everything.
    expect(await check(code(forProducts()), [line('b')])).toEqual({
      ok: false,
      reason: 'no_match',
    });
  });

  it('leaves sale items out on top of that', async () => {
    const both = { excludeSaleItems: true, ...forProducts('a', 'b') };
    const lines = [line('a', { onSale: true }), line('b')];
    expect(await check(code(both), lines)).toMatchObject({ amount: 10_000 });
    // They count towards the minimum, though.
    expect(
      await check(code({ ...both, minSpend: 200_000 }), lines),
    ).toMatchObject({ amount: 10_000 });
    expect(await check(code(both), lines.slice(0, 1))).toEqual({
      ok: false,
      reason: 'no_match',
    });
    // A code for the whole shop says nothing more than before.
    expect(
      await check(code({ excludeSaleItems: true }), lines.slice(0, 1)),
    ).toEqual({ ok: false, reason: 'invalid' });
  });
});

describe('a category', () => {
  const category = (path: string, parentPath: string | null) =>
    [path, { path, parentPath, kind: 'category' }] as const;
  const tree = {
    categoryByPath: new Map([
      category('men', null),
      category('men/topwear', 'men'),
      category('men/shirts', 'men/topwear'),
      category('juniors', null),
      category('juniors/baby', 'juniors'),
      category('juniors/shirts', 'juniors'),
    ]),
  } as unknown as Parameters<typeof pathsOf>[0];

  it('has what is in the categories below it, whatever their address', () => {
    expect(
      pathsOf(tree, { categoryPath: 'men/shirts', ageGroupPath: null }),
    ).toEqual(['men/shirts', 'men/topwear', 'men']);
    expect(
      pathsOf(tree, {
        categoryPath: 'juniors/shirts',
        ageGroupPath: 'juniors/baby',
      }),
    ).toEqual(['juniors/shirts', 'juniors', 'juniors/baby']);
  });

  it('gives its code to all of them', () => {
    const topwear = code({
      scope: 'categories',
      categories: [{ categoryPath: 'men/topwear' }],
    });
    expect(isDiscounted(topwear, line('a'))).toBe(true);
    expect(
      isDiscounted(topwear, line('b', { categories: ['men/jeans', 'men'] })),
    ).toBe(false);
  });
});
