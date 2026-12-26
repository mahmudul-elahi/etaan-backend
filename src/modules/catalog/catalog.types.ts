import type {
  Category,
  Collection,
  FlashSale,
  FlashSaleItem,
  Product,
  ProductPhoto,
  ProductSku,
} from '../../generated/prisma/client.js';
import type { ShopOptions } from './shop-options.js';

export type CatalogProduct = Product & {
  skus: ProductSku[];
  /** In shop order. */
  photos: ProductPhoto[];
};

/** One colour and size of a product: what goes in a bag. */
export interface CatalogSku {
  id: string;
  product: CatalogProduct;
  colour: string;
  size: string;
  /** What is left of it. */
  qty: number;
}

export type Sale = FlashSale & { items: FlashSaleItem[] };

/** A product with the price it has at a moment. */
export interface PricedProduct extends CatalogProduct {
  currentPrice: number;
  /** The "was" price, when it is reduced now. */
  currentCompareAt: number | null;
  /** The running flash sale the price comes from. */
  flashSaleId: string | null;
}

export type StockStatus = 'in_stock' | 'low' | 'out';

/** The whole catalogue as of one revision. Shared between requests: never change it. */
export interface Catalog {
  revision: number;
  /** In tree order: position over all categories. */
  categories: Category[];
  categoryByPath: Map<string, Category>;
  /** Every status, for staff. */
  all: CatalogProduct[];
  /** What the shop shows. */
  active: CatalogProduct[];
  activeBySlug: Map<string, CatalogProduct>;
  /** Every colour and size of every product, by its id. */
  skus: Map<string, CatalogSku>;
  /** The newest and the best selling products of each audience. */
  newIds: Set<string>;
  bestSellerIds: Set<string>;
  options: ShopOptions;
  /** What staff put together, switched on or off. */
  collections: Collection[];
  /** Not over yet, first to start first. */
  sales: Sale[];
}
