import { badChoice } from '../../core/store-api/store-error.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { CatalogProduct } from '../catalog/catalog.types.js';
import { photoKey } from '../catalog/product-facts.js';
import { toFileId, toMediaId } from '../media/media-id.js';
import { recordMediaUse } from '../media/media-use.js';
import type { ProductInput } from './product.schemas.js';

/** The storefront serves photos as WebP. */
export const PHOTO_TYPE = 'image/webp';

type PhotoRow = Omit<
  Prisma.ProductPhotoCreateManyProductInput,
  'id' | 'productId'
>;

/** Those of these ids that are uploads which were confirmed. */
export async function uploadsOf(
  tx: Prisma.TransactionClient,
  mediaIds: string[],
): Promise<{ mediaId: string; width: number; height: number }[]> {
  const files = await tx.mediaFile.findMany({
    where: {
      id: { in: mediaIds.flatMap((mediaId) => toFileId(mediaId) ?? []) },
      contentType: PHOTO_TYPE,
      status: 'READY',
    },
    select: { id: true, key: true, width: true, height: true },
  });
  return files.flatMap(({ id, key, width, height }) =>
    // A photo's address is made from its id, so only a file stored under that name can be one.
    key === photoKey(id) && width && height
      ? [{ mediaId: toMediaId(id), width, height }]
      : [],
  );
}

/**
 * The editor's photo list as rows. A photo is either on the product already or an upload that was
 * confirmed; anything else makes the whole list wrong.
 */
export async function resolvePhotos(
  tx: Prisma.TransactionClient,
  photos: ProductInput['photos'],
  current: CatalogProduct['photos'] = [],
): Promise<PhotoRow[]> {
  const files = await uploadsOf(
    tx,
    photos.map(({ mediaId }) => mediaId),
  );
  return photos.map(({ mediaId, colour, alt }, position) => {
    const kept = current.find((photo) => photo.mediaId === mediaId);
    if (kept) {
      const { src, width, height } = kept;
      return { mediaId, colour, alt, position, src, width, height };
    }
    const file = files.find((upload) => upload.mediaId === mediaId);
    if (!file) throw badChoice('photos');
    const { width, height } = file;
    return { mediaId, colour, alt, position, width, height };
  });
}

/** So nobody deletes them from the media library by accident. */
export const recordPhotoUse = (
  tx: Prisma.TransactionClient,
  productId: string,
  photos: { mediaId: string }[],
): Promise<void> =>
  recordMediaUse(
    tx,
    { entityType: 'product', entityId: productId, field: 'photos' },
    photos.map(({ mediaId }) => mediaId),
  );
