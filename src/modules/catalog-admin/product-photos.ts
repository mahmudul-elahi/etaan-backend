import { badChoice } from '../../core/store-api/store-error.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { CatalogProduct } from '../catalog/catalog.types.js';
import { photoKey } from '../catalog/product-facts.js';
import { toFileId } from '../media/media-id.js';
import type { ProductInput } from './product.schemas.js';

/** The storefront serves photos as WebP. */
export const PHOTO_TYPE = 'image/webp';
const OWNER = 'product';

type PhotoRow = Omit<
  Prisma.ProductPhotoCreateManyProductInput,
  'id' | 'productId'
>;

/**
 * The editor's photo list as rows. A photo is either on the product already or an upload that was
 * confirmed; anything else makes the whole list wrong.
 */
export async function resolvePhotos(
  tx: Prisma.TransactionClient,
  photos: ProductInput['photos'],
  current: CatalogProduct['photos'] = [],
): Promise<PhotoRow[]> {
  const fileIds = photos.flatMap((photo) => toFileId(photo.mediaId) ?? []);
  const files = await tx.mediaFile.findMany({
    where: { id: { in: fileIds }, contentType: PHOTO_TYPE, status: 'READY' },
    select: { id: true, key: true, width: true, height: true },
  });
  return photos.map(({ mediaId, colour, alt }, position) => {
    const kept = current.find((photo) => photo.mediaId === mediaId);
    if (kept) {
      const { src, width, height } = kept;
      return { mediaId, colour, alt, position, src, width, height };
    }
    // A photo's address is made from its id, so only a file stored under that name can be one.
    const file = files.find(
      ({ id, key }) => id === toFileId(mediaId) && key === photoKey(id),
    );
    if (!file?.width || !file.height) throw badChoice('photos');
    const { width, height } = file;
    return { mediaId, colour, alt, position, width, height };
  });
}

/** Tells the media library which files the product uses, so nobody deletes them by accident. */
export async function recordPhotoUse(
  tx: Prisma.TransactionClient,
  productId: string,
  photos: { mediaId: string }[],
): Promise<void> {
  await tx.mediaUsage.deleteMany({
    where: { entityType: OWNER, entityId: productId },
  });
  const fileIds = photos.flatMap((photo) => toFileId(photo.mediaId) ?? []);
  await tx.mediaUsage.createMany({
    data: [...new Set(fileIds)].map((mediaFileId) => ({
      mediaFileId,
      entityType: OWNER,
      entityId: productId,
      field: 'photos',
    })),
  });
}
