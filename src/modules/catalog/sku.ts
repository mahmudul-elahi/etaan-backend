import type { Catalog, CatalogSku, StockStatus } from './catalog.types.js';
import {
  noPhoto,
  priceAt,
  skuId,
  stockStatus,
  toImage,
  type Photo,
} from './product-facts.js';
import { colourOf } from './shop-options.js';

// One colour and size of a product, as a bag, a checkout and an order see it.

/** A SKU as rows store it. */
export interface SkuKey {
  productId: string;
  colour: string;
  size: string;
}

export const keyOf = ({ product, colour, size }: CatalogSku): SkuKey => ({
  productId: product.id,
  colour,
  size,
});

/** Only the key, of a row that has more. */
export const skuKey = ({ productId, colour, size }: SkuKey): SkuKey => ({
  productId,
  colour,
  size,
});

export const sameSku = (a: SkuKey, b: SkuKey) =>
  a.productId === b.productId && a.colour === b.colour && a.size === b.size;

export const findSku = (
  catalog: Catalog,
  key: SkuKey,
): CatalogSku | undefined =>
  catalog.skus.get(skuId(key.productId, key.colour, key.size));

/** How many of one SKU a customer can have in a bag. A flash sale has its own limit. */
export const MAX_PER_LINE = 10;

export interface Offer {
  /** Poisha, today. */
  price: number;
  /** The most one customer can buy now: the limit, or what is left. */
  maxQty: number;
  /** `sold_out` may come back; `unavailable` isn't in the shop any more. */
  status: 'ok' | 'sold_out' | 'unavailable';
  /** At a price below the usual one: discount codes may leave it out. */
  onSale: boolean;
  stockStatus: StockStatus;
}

export function offerOf(catalog: Catalog, sku: CatalogSku, now: Date): Offer {
  const { product, qty } = sku;
  const {
    currentPrice: price,
    currentCompareAt,
    flashSaleId,
  } = priceAt(catalog, product, now);
  const onSale = currentCompareAt !== null;
  if (product.status !== 'active')
    return {
      price,
      onSale,
      maxQty: 0,
      status: 'unavailable',
      stockStatus: 'out',
    };
  const sale = catalog.sales.find(({ id }) => id === flashSaleId);
  const limit = sale?.perCustomerLimit ?? MAX_PER_LINE;
  return {
    price,
    onSale,
    maxQty: Math.min(limit, qty),
    status: qty > 0 ? 'ok' : 'sold_out',
    stockStatus: stockStatus(qty, product.lowStockThreshold),
  };
}

/** The first photo of its colour. */
export const photoOf = ({ product, colour }: CatalogSku): Photo =>
  product.photos.find((photo) => photo.colour === colour) ??
  product.photos[0] ??
  noPhoto(product.name);

/** What a line shows of it. */
export const toLineItem = (catalog: Catalog, sku: CatalogSku) => ({
  skuId: sku.id,
  product: {
    id: sku.product.id,
    slug: sku.product.slug,
    name: sku.product.name,
    image: toImage(photoOf(sku)),
  },
  colour: {
    code: sku.colour,
    name: colourOf(catalog.options, sku.colour).name,
  },
  size: { code: sku.size, label: sku.size },
});
