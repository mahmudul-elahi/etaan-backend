import type {
  Catalog,
  CatalogProduct,
  PricedProduct,
} from './catalog.types.js';
import type { ProductFilters } from './catalog.schemas.js';
import { money, productStock } from './product-facts.js';
import { colourOf, labelled, type ShopOptions } from './shop-options.js';

const matches = (wanted: string[], values: (string | null)[]) =>
  wanted.length === 0 ||
  values.some((value) => value !== null && wanted.includes(value));

/** Sizes match in any case: links from before the storefront kept their capitals say "m" for M. */
const lower = (values: string[]) => values.map((value) => value.toLowerCase());

/** Any of the values within one filter, and every filter at once. Prices are today's. */
export const filterProducts = (
  products: PricedProduct[],
  filters: ProductFilters,
) =>
  products.filter(
    (product) =>
      matches(lower(filters.size), lower(product.sizes)) &&
      matches(filters.colour, product.colours) &&
      matches(filters.fit, [product.fit]) &&
      matches(filters.productType, [product.productType]) &&
      matches(filters.season, [product.season]) &&
      (filters.priceMin === undefined ||
        product.currentPrice >= filters.priceMin) &&
      (filters.priceMax === undefined ||
        product.currentPrice <= filters.priceMax) &&
      (!filters.inStock || productStock(product) !== 'out'),
  );

const ORDER: Record<
  Exclude<ProductFilters['sort'], 'relevance'>,
  (a: PricedProduct, b: PricedProduct) => number
> = {
  newest: (a, b) => b.publishedAt.getTime() - a.publishedAt.getTime(),
  best_selling: (a, b) => a.salesRank - b.salesRank,
  price_asc: (a, b) => a.currentPrice - b.currentPrice,
  price_desc: (a, b) => b.currentPrice - a.currentPrice,
  name_asc: (a, b) => a.name.localeCompare(b.name),
};

/** Equal products keep the order they came in; "relevance" is that order. */
export const sortProducts = (
  products: PricedProduct[],
  sort: ProductFilters['sort'],
) => (sort === 'relevance' ? products : products.toSorted(ORDER[sort]));

/** The collections that are switched on, by name. */
export const activeCollections = ({ collections }: Catalog) => ({
  items: collections
    .filter(({ active }) => active)
    .map(({ id, name }) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name)),
});

/** One page. A page past the end is empty, not an error. */
export function pageOf<T>(items: T[], page: number, pageSize: number) {
  const total = items.length;
  const start = (page - 1) * pageSize;
  return {
    items: items.slice(start, start + pageSize),
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.ceil(total / pageSize),
    },
  };
}

function countOf(values: (string | null)[]) {
  const counts = new Map<string, number>();
  for (const value of values)
    if (value !== null) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts];
}

/** What can be filtered by, and how many of these products each choice has. */
export function facetsOf(shop: ShopOptions, products: PricedProduct[]) {
  const sizeOrder = shop.sizeSets.flatMap((set) => set.sizes);
  const prices = products.map((product) => product.currentPrice);
  const options = (
    values: (string | null)[],
    list: { code: string; name: string }[],
  ) =>
    countOf(values).map(([code, count]) => ({
      ...labelled(list, code),
      count,
    }));
  return {
    size: options(
      products.flatMap((product) => product.sizes),
      [], // a size is its own label
    ).sort((a, b) => sizeOrder.indexOf(a.code) - sizeOrder.indexOf(b.code)),
    colour: countOf(products.flatMap((product) => product.colours)).map(
      ([code, count]) => {
        const { name, swatch } = colourOf(shop, code);
        return { code, label: name, swatch, count };
      },
    ),
    price: {
      min: money(prices.length > 0 ? Math.min(...prices) : 0),
      max: money(prices.length > 0 ? Math.max(...prices) : 0),
    },
    fit: options(
      products.map((product) => product.fit),
      shop.fits,
    ),
    productType: options(
      products.map((product) => product.productType),
      shop.productTypes,
    ),
    season: options(
      products.map((product) => product.season),
      shop.seasons,
    ),
  };
}

const plain = (text: string) =>
  text.toLocaleLowerCase().normalize('NFC').trim();

/** Products with every word in their name, type, colours or fit; words in the name count double. */
export function searchProducts<P extends CatalogProduct>(
  products: P[],
  query: string,
): P[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  return products
    .flatMap((product) => {
      const name = plain(product.name);
      const extra = plain(
        `${product.productType} ${product.colours.join(' ')} ${product.fit ?? ''}`,
      );
      let score = 0;
      for (const word of words) {
        if (name.includes(word)) score += 2;
        else if (extra.includes(word)) score += 1;
        else return [];
      }
      return [{ product, score }];
    })
    .sort((a, b) => b.score - a.score)
    .map(({ product }) => product);
}
