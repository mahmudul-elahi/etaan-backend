import { env } from '../../core/config/env.validation.js';
import { toFileId, toMediaId } from '../media/media-id.js';
import { FILES_PREFIX } from '../media/media-storage.js';
import type { ProductPhoto } from '../../generated/prisma/client.js';
import type {
  Catalog,
  CatalogProduct,
  PricedProduct,
  StockStatus,
} from './catalog.types.js';

// What the shop and the console both work out from a product.

export const AUDIENCES = ['men', 'women', 'juniors'] as const;
export type Audience = (typeof AUDIENCES)[number];
export const isAudience = (value: string): value is Audience =>
  (AUDIENCES as readonly string[]).includes(value);

/** "men/shirts" → "men". */
export const audienceOf = (path: string) => path.split('/')[0] ?? path;

export const money = (amount: number) => ({ amount, currency: 'BDT' as const });

/** The main category first, then the age group. */
export const categoriesOf = (
  product: Pick<CatalogProduct, 'categoryPath' | 'ageGroupPath'>,
) => [
  product.categoryPath,
  ...(product.ageGroupPath ? [product.ageGroupPath] : []),
];

/** One colour and size of a product. "One size" and "28.5" are written so that they fit an address. */
export const skuId = (productId: string, colour: string, size: string) =>
  `${productId}-${colour}-${size.replace(/[^A-Za-z0-9_-]/g, '_')}`;

/** Every colour in every size, in shop order, with what is left of it. */
export function stockLines(
  product: Pick<CatalogProduct, 'colours' | 'sizes' | 'skus'>,
) {
  return product.colours.flatMap((colour) =>
    product.sizes.map((size) => ({
      colour,
      size,
      qty:
        product.skus.find((sku) => sku.colour === colour && sku.size === size)
          ?.qty ?? 0,
    })),
  );
}

export function stockStatus(qty: number, lowAt: number): StockStatus {
  if (qty === 0) return 'out';
  return qty <= lowAt ? 'low' : 'in_stock';
}

/** Sold out when every size is; low when no size has more than a few left. */
export const productStock = (product: CatalogProduct): StockStatus =>
  stockStatus(
    Math.max(0, ...stockLines(product).map((line) => line.qty)),
    product.lowStockThreshold,
  );

/**
 * The same for staff, who have to refill it: low as soon as one size is running out, whatever is
 * left of the others.
 */
export function stockToRefill(product: CatalogProduct): StockStatus {
  const left = stockLines(product).map(({ qty }) => qty);
  if (left.every((qty) => qty === 0)) return 'out';
  return left.some((qty) => qty > 0 && qty <= product.lowStockThreshold)
    ? 'low'
    : 'in_stock';
}

/** The flash price while its sale runs (and the usual price as "was"), else the usual one. */
export function priceAt(
  { sales }: Pick<Catalog, 'sales'>,
  product: CatalogProduct,
  now: Date,
): PricedProduct {
  for (const sale of sales) {
    if (now < sale.startsAt || now >= sale.endsAt) continue;
    const item = sale.items.find((entry) => entry.productId === product.id);
    // Its usual price may have come down since: a sale never makes it dearer.
    if (item && item.price < product.price)
      return {
        ...product,
        currentPrice: item.price,
        currentCompareAt: product.price,
        flashSaleId: sale.id,
      };
  }
  return {
    ...product,
    currentPrice: product.price,
    currentCompareAt: product.compareAtPrice,
    flashSaleId: null,
  };
}

/** Where the storefront serves an uploaded photo from; it reads it from our GET /api/media/:id. */
const PROXY_PATH = '/media';

/**
 * A photo's address: on the public photo host (MEDIA_PUBLIC_URL) when there is one, else through
 * the storefront's server.
 */
export function photoUrl(photo: { mediaId: string; src: string | null }) {
  if (photo.src) return photo.src;
  const fileId = toFileId(photo.mediaId);
  const { MEDIA_PUBLIC_URL: host } = env();
  return fileId && host.startsWith('https://')
    ? `${host}/${photoKey(fileId)}`
    : proxyUrl(photo.mediaId);
}

/** Through the storefront's server, whatever type it is: for the logo and the tab icon. */
export const proxyUrl = (mediaId: string) => `${PROXY_PATH}/${mediaId}`;

/** The other way round: the upload behind an address of ours; null when it isn't one. */
export function mediaIdOf(src: string): string | null {
  const id = /^\/media\/(med_[0-9a-f]{32})$/.exec(src)?.[1];
  if (id) return id;
  const { MEDIA_PUBLIC_URL: host } = env();
  const fileId = host && /([0-9a-f-]{36})\.webp$/.exec(src)?.[1];
  return fileId && src === `${host}/${photoKey(fileId)}`
    ? toMediaId(fileId)
    : null;
}

/** Photos are WebP; the shop's logo and tab icon can be PNG. */
const ENDINGS = { 'image/webp': 'webp', 'image/png': 'png' } as const;
export type PhotoType = keyof typeof ENDINGS;
export const PHOTO_TYPES = Object.keys(ENDINGS) as PhotoType[];
export const isPhotoType = (type: string): type is PhotoType =>
  Object.hasOwn(ENDINGS, type);
export const endingOf = (type: PhotoType) => ENDINGS[type];

/** Where a photo is on the storage disk. */
export const photoKey = (fileId: string, type: PhotoType = 'image/webp') =>
  `${FILES_PREFIX}${fileId}.${ENDINGS[type]}`;

/** What the shop needs of a photo. */
export type Photo = Pick<
  ProductPhoto,
  'mediaId' | 'src' | 'alt' | 'width' | 'height'
>;

export const toImage = (photo: Photo) => ({
  src: photoUrl(photo),
  alt: photo.alt,
  width: photo.width,
  height: photo.height,
});

/** Shown when a product has no photo of a colour, which publishing doesn't allow. */
export const noPhoto = (name: string): Photo => ({
  mediaId: '',
  src: '/icon.svg',
  alt: name,
  width: 1200,
  height: 1500,
});

/** One colour's photos, as the shop shows them. */
export const imagesOf = (product: CatalogProduct, colour: string) =>
  product.photos.filter((photo) => photo.colour === colour).map(toImage);

/** The first photo of the first colour, and the next one for when the pointer is over it. */
export function coverOf(product: CatalogProduct) {
  const [main, hover] = imagesOf(product, product.colours[0] ?? '');
  return { main, hover };
}
