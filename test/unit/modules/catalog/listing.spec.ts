import type { CatalogProduct } from '@src/modules/catalog/catalog.types.js';
import { productListSchema } from '@src/modules/catalog/catalog.schemas.js';
import {
  facetsOf,
  filterProducts,
  pageOf,
  searchProducts,
  sortProducts,
} from '@src/modules/catalog/listing.js';
import {
  colourOf,
  sizeGuideIdOf,
  type ShopOptions,
} from '@src/modules/catalog/shop-options.js';
import { priceAt, productStock } from '@src/modules/catalog/product-facts.js';

const row = (code: string, name: string, position = 0) => ({
  code,
  name,
  position,
  hidden: false,
});
const options: ShopOptions = {
  colours: [{ ...row('white', 'White'), swatch: '#FFFFFF' }],
  fits: [row('slim', 'Slim fit')],
  seasons: [row('summer', 'Summer')],
  productTypes: [
    { ...row('shirt', 'Shirt'), bottoms: false },
    { ...row('jeans', 'Jeans'), bottoms: true },
  ],
  sizeSets: [
    { id: 'tops', name: '', sizes: ['S', 'M'], position: 0, hidden: false },
    { id: 'kids', name: '', sizes: ['30'], position: 1, hidden: false },
  ],
  sizeGuides: [
    { id: 'tops', title: '', sizeSetId: 'tops', diagram: 'top' },
    { id: 'kids-tops', title: '', sizeSetId: 'kids', diagram: 'top' },
    { id: 'kids-bottoms', title: '', sizeSetId: 'kids', diagram: 'bottom' },
  ],
};

const NOW = new Date('2026-12-21T12:00:00Z');

const product = (over: Partial<CatalogProduct>): CatalogProduct =>
  ({
    id: 'prd_1',
    name: 'Oxford shirt',
    productType: 'shirt',
    fit: 'regular',
    season: 'summer',
    colours: ['white', 'navy'],
    sizes: ['S', 'M'],
    price: 200_000,
    compareAtPrice: null,
    lowStockThreshold: 5,
    salesRank: 1,
    publishedAt: new Date('2026-12-01'),
    skus: [{ productId: 'prd_1', colour: 'white', size: 'S', qty: 3 }],
    photos: [],
    ...over,
  }) as CatalogProduct;

const shirt = product({});
const jeans = product({
  id: 'prd_2',
  name: 'Navy jeans',
  productType: 'jeans',
  fit: 'slim',
  season: null,
  colours: ['black'],
  sizes: ['30'],
  price: 300_000,
  compareAtPrice: 350_000,
  skus: [],
});
const priced = [shirt, jeans].map((p) => priceAt({ sales: [] }, p, NOW));
const filters = (query: object) => productListSchema.parse(query);
const idsOf = (list: { id: string }[]) => list.map(({ id }) => id);

describe('product listing', () => {
  it('matches any value within a filter and every filter together', () => {
    const find = (query: object) =>
      idsOf(filterProducts(priced, filters(query)));
    expect(find({})).toEqual(['prd_1', 'prd_2']);
    expect(find({ size: ['M', '30'] })).toEqual(['prd_1', 'prd_2']);
    expect(find({ size: 'm' })).toEqual(['prd_1']);
    expect(find({ size: ['M', '30'], colour: 'black' })).toEqual(['prd_2']);
    expect(find({ inStock: 'true' })).toEqual(['prd_1']);
    expect(find({ season: 'winter' })).toEqual([]);
  });

  it('uses the flash price while the sale runs, and only then', () => {
    const sale = {
      id: 'flash',
      title: '',
      href: '/',
      startsAt: new Date('2026-12-20T00:00:00Z'),
      endsAt: new Date('2026-12-22T00:00:00Z'),
      perCustomerLimit: 2,
      banner: null,
      version: 1,
      deletedAt: null,
      deletedBy: null,
      items: [{ flashSaleId: 'flash', productId: 'prd_1', price: 99_000 }],
    };
    const at = (now: Date) => priceAt({ sales: [sale] }, shirt, now);
    expect(at(NOW)).toMatchObject({
      currentPrice: 99_000,
      currentCompareAt: 200_000,
      flashSaleId: 'flash',
    });
    expect(at(sale.startsAt).flashSaleId).toBe('flash');
    expect(at(sale.endsAt)).toMatchObject({
      currentPrice: 200_000,
      currentCompareAt: null,
      flashSaleId: null,
    });
    const cheap = filters({ priceMax: 100_000 });
    expect(idsOf(filterProducts([at(NOW)], cheap))).toEqual(['prd_1']);
    expect(filterProducts([at(sale.endsAt)], cheap)).toEqual([]);
  });

  it('ranks words in the name above words in the type or colours', () => {
    expect(idsOf(searchProducts([shirt, jeans], 'navy'))).toEqual([
      'prd_2',
      'prd_1',
    ]);
    expect(idsOf(searchProducts([shirt, jeans], ' OXFORD  white '))).toEqual([
      'prd_1',
    ]);
    expect(searchProducts([shirt, jeans], 'oxford silk')).toEqual([]);
  });

  it('sorts without touching the list, and pages past the end are empty', () => {
    expect(idsOf(sortProducts(priced, 'price_desc'))).toEqual([
      'prd_2',
      'prd_1',
    ]);
    expect(idsOf(priced)).toEqual(['prd_1', 'prd_2']);
    expect(pageOf(priced, 2, 1).pagination).toEqual({
      page: 2,
      pageSize: 1,
      total: 2,
      totalPages: 2,
    });
    expect(pageOf(priced, 9, 1).items).toEqual([]);
  });

  it('counts the filters on offer; an empty list has none', () => {
    const facets = facetsOf(options, priced);
    expect(facets.size.map(({ code }) => code)).toEqual(['S', 'M', '30']);
    expect(facets.season).toEqual([
      { code: 'summer', label: 'Summer', count: 1 },
    ]);
    expect(facets.price.max.amount).toBe(300_000);
    expect(facetsOf(options, []).price).toEqual({
      min: { amount: 0, currency: 'BDT' },
      max: { amount: 0, currency: 'BDT' },
    });
  });

  it('calls a product low or sold out by its best size', () => {
    const stocked = (qty: number) =>
      productStock(
        product({
          skus: [
            {
              productId: 'prd_1',
              colour: 'navy',
              size: 'M',
              qty,
              barcode: '',
            },
          ],
        }),
      );
    expect([0, 1, 5, 6].map(stocked)).toEqual([
      'out',
      'low',
      'low',
      'in_stock',
    ]);
  });

  it('picks the size guide by sizes, then by kind of garment', () => {
    const guide = (
      sizeSet: string,
      productType: string,
      sizeGuideId: string | null = null,
    ) =>
      sizeGuideIdOf(
        { options, categoryByPath: new Map([['men/x', { sizeGuideId }]]) },
        { sizeSet, productType, categoryPath: 'men/x', ageGroupPath: null },
      );
    expect(guide('kids', 'jeans')).toBe('kids-bottoms');
    expect(guide('kids', 'shirt')).toBe('kids-tops');
    expect(guide('tops', 'jeans')).toBe('tops');
    expect(guide('kids', 'jeans', 'tops')).toBe('tops');
    // Not there any more.
    expect(guide('kids', 'jeans', 'gone')).toBe('kids-bottoms');
  });

  it('still shows a colour that left the list', () => {
    expect(colourOf(options, 'white').name).toBe('White');
    expect(colourOf(options, 'lime')).toEqual({
      code: 'lime',
      name: 'lime',
      swatch: '#CCCCCC',
    });
  });
});
