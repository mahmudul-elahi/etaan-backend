import type {
  Catalog,
  CatalogProduct,
  CatalogSku,
} from '@src/modules/catalog/catalog.types.js';
import { stockToRefill } from '@src/modules/catalog/product-facts.js';
import { offerOf } from '@src/modules/catalog/sku.js';
import { bagLines, toCartView } from '@src/modules/cart/cart-view.js';
import { lowStock } from '@src/modules/overview/overview.service.js';

const NOW = new Date('2026-12-22T12:00:00Z');
const key = { productId: 'prd_1', colour: 'white', size: 'M' };

const product = (quantities: number[], over: Partial<CatalogProduct> = {}) =>
  ({
    id: 'prd_1',
    slug: 'oxford-shirt',
    name: 'Oxford shirt',
    status: 'active',
    colours: ['white'],
    sizes: ['M', 'L', 'XL'].slice(0, quantities.length),
    price: 100_000,
    compareAtPrice: null,
    lowStockThreshold: 5,
    photos: [],
    skus: quantities.map((qty, i) => ({
      ...key,
      size: ['M', 'L', 'XL'][i],
      qty,
    })),
    ...over,
  }) as unknown as CatalogProduct;

const catalogOf = (item: CatalogProduct, sales: unknown[] = []) => {
  const sku: CatalogSku = {
    id: 'prd_1-white-M',
    product: item,
    colour: 'white',
    size: 'M',
    qty: item.skus[0]!.qty,
  };
  const catalog = {
    sales,
    skus: new Map([[sku.id, sku]]),
    options: { colours: [{ code: 'white', name: 'White', swatch: '#fff' }] },
  } as unknown as Catalog;
  return { catalog, sku };
};
const sale = {
  id: 'sale',
  startsAt: new Date('2026-12-22T00:00:00Z'),
  endsAt: new Date('2026-12-23T00:00:00Z'),
  perCustomerLimit: 2,
  items: [{ productId: 'prd_1', price: 70_000 }],
};

describe('what the shop offers of a SKU', () => {
  const offer = (item: CatalogProduct, sales?: unknown[]) => {
    const { catalog, sku } = catalogOf(item, sales);
    return offerOf(catalog, sku, NOW);
  };

  it('is at most 10 pieces, 2 in a flash sale, and never more than are left', () => {
    expect(offer(product([50]))).toMatchObject({ price: 100_000, maxQty: 10 });
    expect(offer(product([50]), [sale])).toMatchObject({
      price: 70_000,
      maxQty: 2,
    });
    expect(offer(product([1]), [sale]).maxQty).toBe(1);
  });

  it('is nothing when it is sold out or not in the shop', () => {
    expect(offer(product([0]))).toMatchObject({
      maxQty: 0,
      status: 'sold_out',
    });
    expect(offer(product([9], { status: 'archived' }))).toMatchObject({
      maxQty: 0,
      status: 'unavailable',
    });
  });
});

describe('the bag', () => {
  const view = (item: CatalogProduct, qty: number, seenPrice = 100_000) => {
    const { catalog } = catalogOf(item);
    return toCartView(
      catalog,
      'cart',
      bagLines(catalog, [{ ...key, qty, seenPrice }], NOW),
      null,
    );
  };

  it('lowers a line to what is left, and says so', () => {
    const cart = view(product([3]), 5);
    expect(cart.lines[0]).toMatchObject({ qty: 3, priceChanged: null });
    expect(cart.pricing.total.amount).toBe(300_000);
    expect(cart.warnings).toEqual([
      {
        code: 'QTY_REDUCED',
        lineId: 'prd_1-white-M',
        requested: 5,
        applied: 3,
      },
    ]);
  });

  it('keeps what is sold out, and counts nothing for it', () => {
    const cart = view(product([0]), 2, 90_000);
    expect(cart.lines[0]).toMatchObject({
      qty: 2,
      status: 'sold_out',
      priceChanged: null,
    });
    expect(cart.pricing.total.amount).toBe(0);
    expect(cart.warnings).toEqual([]);
  });

  it('leaves out a size the product no longer has', () => {
    const { catalog } = catalogOf(product([3]));
    const line = { ...key, size: 'S', qty: 1, seenPrice: 1 };
    expect(bagLines(catalog, [line], NOW)).toEqual([]);
  });
});

describe('stock staff have to refill', () => {
  it('is low as soon as one size is, and out when all are', () => {
    expect(stockToRefill(product([50, 5]))).toBe('low');
    expect(stockToRefill(product([50, 0]))).toBe('in_stock');
    expect(stockToRefill(product([0, 0]))).toBe('out');
  });

  it('is listed with the scarcest size, sold out ones left out', () => {
    const active = [
      product([4, 2, 0]),
      product([0], { id: 'prd_2' }),
      product([1], { id: 'prd_3', name: 'Polo' }),
    ];
    expect(lowStock({ active })).toEqual([
      {
        id: 'prd_3:M',
        productId: 'prd_3',
        name: 'Polo · M',
        left: 1,
        threshold: 5,
      },
      {
        id: 'prd_1:L',
        productId: 'prd_1',
        name: 'Oxford shirt · L',
        left: 2,
        threshold: 5,
      },
    ]);
  });
});
