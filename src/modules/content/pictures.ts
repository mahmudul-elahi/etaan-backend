import { z } from 'zod';
import { line } from '../../core/store-api/fields.js';
import { badChoice } from '../../core/store-api/store-error.js';
import { Prisma } from '../../generated/prisma/client.js';
import {
  mediaIdOf,
  photoUrl,
  proxyUrl,
  type PhotoType,
} from '../catalog/product-facts.js';
import { toFileId } from '../media/media-id.js';
import { shopPath } from './links.js';

// Pictures staff put on the home page, on flash sales and discount codes, and the shop's own logo.

type Tx = Prisma.TransactionClient;

export const pictureSchema = z.object({
  src: z.string().min(1).max(500),
  alt: line(0, 200),
  width: z.int().positive().max(20_000),
  height: z.int().positive().max(20_000),
});
export type Picture = z.output<typeof pictureSchema>;

/** One for wide screens and one for phones. */
export const bannerPictures = {
  desktopImage: pictureSchema,
  mobileImage: pictureSchema,
};
/** Of a flash sale: it leads to the sale. */
export const saleBannerSchema = z.object(bannerPictures);
/** Of a discount code: it leads where staff say. */
export const codeBannerSchema = z.object({ ...bannerPictures, href: shopPath });
export type SaleBanner = z.output<typeof saleBannerSchema>;
export type CodeBanner = z.output<typeof codeBannerSchema>;

/** Uploads are kept by their id: where they are served from can change. */
export const shownPicture = <P extends { src: string }>(picture: P): P => {
  const mediaId = mediaIdOf(picture.src);
  return mediaId
    ? { ...picture, src: photoUrl({ mediaId, src: null }) }
    : picture;
};

/** A stored banner as a page needs it; null when there is none, or somebody broke it by hand. */
export function shownBanner<B extends SaleBanner>(
  schema: z.ZodType<B>,
  stored: Prisma.JsonValue,
): B | null {
  const { data } = schema.safeParse(stored);
  return data
    ? {
        ...data,
        desktopImage: shownPicture(data.desktopImage),
        mobileImage: shownPicture(data.mobileImage),
      }
    : null;
}

/** For the column: undefined leaves what is there, null takes it away. */
export const bannerColumn = (banner: SaleBanner | null | undefined) =>
  banner === null ? Prisma.DbNull : banner;

export const picturesOf = (banner: SaleBanner | null | undefined) =>
  banner ? [banner.desktopImage, banner.mobileImage] : [];

/** The uploads behind these pictures, for `recordMediaUse`. */
export const mediaIdsOf = (pictures: Picture[]): string[] =>
  pictures.flatMap(({ src }) => mediaIdOf(src) ?? []);

/**
 * Pictures are uploads of ours, or ones the storefront ships ("/mock/…"): never from elsewhere.
 * An upload is kept by its id, with the size it really has.
 */
export async function usePictures(
  tx: Tx,
  pictures: Picture[],
  field: string,
): Promise<void> {
  const files = await uploadsBehind(tx, pictures, ['image/webp']);
  pictures.forEach((picture, index) => {
    if (mediaIdOf(picture.src)) {
      const file = files[index];
      if (!file) throw badChoice(field);
      Object.assign(picture, file);
    } else if (
      !/^\/(?!media\/)[\w./-]+$/.test(picture.src) ||
      picture.src.includes('//')
    )
      throw badChoice(field);
  });
}

/** Each picture's upload, with the address and the size it really has; null when it isn't one. */
export async function uploadsBehind(
  tx: Tx,
  pictures: Pick<Picture, 'src'>[],
  types: PhotoType[],
): Promise<(Pick<Picture, 'src' | 'width' | 'height'> | null)[]> {
  const uploads = pictures.map(({ src }) => mediaIdOf(src));
  const files = await tx.mediaFile.findMany({
    where: {
      id: { in: uploads.flatMap((id) => (id ? (toFileId(id) ?? []) : [])) },
      contentType: { in: types },
      status: 'READY',
    },
    select: { id: true, width: true, height: true },
  });
  return uploads.map((mediaId) => {
    const file = mediaId && files.find(({ id }) => id === toFileId(mediaId));
    return file && file.width && file.height
      ? { src: proxyUrl(mediaId), width: file.width, height: file.height }
      : null;
  });
}
