import { createHmac } from 'node:crypto';

export const STOREFRONT_CACHE_QUEUE = 'storefront-cache';
export const REFRESH_TAGS_JOB = 'refresh-tags';

export interface RefreshTagsJob {
  tags: string[];
}

/** The storefront takes at most 64 tags and 8 KB per call. */
export const MAX_TAGS_PER_CALL = 32;

/** Signature headers of a call to the storefront's POST /api/revalidate. */
export function signedHeaders(secret: string, body: string, now: number) {
  const timestamp = String(Math.floor(now / 1000));
  const signature = createHmac('sha256', secret)
    .update(`${timestamp}.${body}`)
    .digest('hex');
  return {
    'content-type': 'application/json',
    'x-timestamp': timestamp,
    'x-signature': `sha256=${signature}`,
  };
}

// Cache tags, named as in the storefront's src/lib/cache/catalog-tags.ts.

const EVERYWHERE = ['listing', 'home', 'nav', 'sitemap', 'llms'];

export const productTags = (
  product: { id: string; slug: string },
  previousSlug = product.slug,
) => [
  `product:${product.id}`,
  `product-slug:${product.slug}`,
  `product-slug:${previousSlug}`,
  `price:${product.id}`,
  `stock:${product.id}`,
  'product-index',
  ...EVERYWHERE,
];

export const stockTags = (productId: string) => [
  `stock:${productId}`,
  'listing',
];

/** Its price and "sale" badge: a flash sale began or ended. */
export const priceTags = (productId: string) => [
  `price:${productId}`,
  `stock:${productId}`,
  'listing',
  'home',
];

export const PAGE_SEO_TAG = 'page-seo';

export const categoryTags = (path: string) => [
  `category:${path}`,
  `facets:${path}`,
  'category-index',
  ...EVERYWHERE,
];
