import { randomUUID } from 'node:crypto';
import { buffer } from 'node:stream/consumers';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  InjectDisk,
  StorageFileNotFoundError,
  type StorageDisk,
} from '@nestjs/storage';
import sharp from 'sharp';
import { z } from 'zod';
import type { Env } from '../../core/config/env.validation.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { isUniqueViolation } from '../../core/database/unique-violation.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { notFound, StoreError } from '../../core/store-api/store-error.js';
import { photoKey, photoUrl } from '../catalog/product-facts.js';
import {
  IMMUTABLE,
  MEDIA_DISK,
  PENDING_PREFIX,
} from '../media/media-storage.js';
import { toFileId, toMediaId } from '../media/media-id.js';
import { PHOTO_TYPE } from './product-photos.js';

const UPLOAD_TTL = 15 * 60_000;
/** The console shrinks photos before it sends them. */
const MAX_BYTES = 3 * 1024 * 1024;
const MAX_SIDE = 2000;

const side = z.int().min(1).max(MAX_SIDE);
export const uploadRequestSchema = z.object({
  contentType: z.literal(PHOTO_TYPE),
  bytes: z.int().min(1).max(MAX_BYTES),
  width: side,
  height: side,
});
export const uploadBytesSchema = z.object({
  contentType: z.literal(PHOTO_TYPE),
  data: z.base64(),
});

type Announced = z.output<typeof uploadRequestSchema>;

const announcedKey = (fileId: string) => `store:photo:${fileId}`;
const bytesKey = (fileId: string) => `store:photo:${fileId}:bytes`;
/** Where a browser puts a photo itself (MEDIA_DIRECT_UPLOAD), until it is confirmed. */
const pendingKey = (fileId: string) => `${PENDING_PREFIX}${fileId}.webp`;

const noUpload = () => notFound('This upload does not exist.');

/** The bytes have to be the picture that was announced, and really decode as one. */
async function assertAnnounced(bytes: Buffer, announced: Announced) {
  const picture = await sharp(bytes)
    .metadata()
    .then(async (metadata) => {
      await sharp(bytes).stats();
      return metadata;
    })
    .catch(() => null);
  if (
    picture?.format !== 'webp' ||
    bytes.length !== announced.bytes ||
    picture.width !== announced.width ||
    picture.height !== announced.height
  )
    throw new StoreError(
      422,
      'VALIDATION_FAILED',
      'This file is not the photo announced.',
    );
}

/**
 * Photo uploads from the product editor: announce, send the bytes, confirm. With
 * MEDIA_DIRECT_UPLOAD the browser puts the bytes in the bucket itself; without it they come through
 * the storefront's server and wait in Redis. Only a confirmed upload is a file of the media library.
 */
@Injectable()
export class PhotoUploadsService {
  private readonly direct: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    @InjectDisk(MEDIA_DISK) private readonly disk: StorageDisk,
    config: ConfigService<Env, true>,
  ) {
    this.direct = config.get('MEDIA_DIRECT_UPLOAD', { infer: true });
  }

  async announce(photo: Announced) {
    const fileId = randomUUID();
    await this.redis.setJson(announcedKey(fileId), photo, UPLOAD_TTL);
    const mediaId = toMediaId(fileId);
    return {
      mediaId,
      upload: await this.uploadTo(fileId, photo.bytes),
      expiresAt: new Date(Date.now() + UPLOAD_TTL).toISOString(),
    };
  }

  /** The bytes, passed on by the storefront's server. */
  async receive(mediaId: string, data: string): Promise<void> {
    const { fileId, announced } = await this.find(mediaId);
    await assertAnnounced(Buffer.from(data, 'base64'), announced);
    await this.redis.set(bytesKey(fileId), data, UPLOAD_TTL);
  }

  /** Keeps the photo. From here on it can be put on a product. Asking twice is fine. */
  async confirm(mediaId: string) {
    const fileId = toFileId(mediaId);
    const saved = fileId
      ? await this.prisma.mediaFile.findUnique({ where: { id: fileId } })
      : null;
    if (saved?.width && saved.height)
      return answer(mediaId, saved.width, saved.height);

    const { fileId: id, announced } = await this.find(mediaId);
    const bytes = await this.uploaded(id, announced);
    const key = photoKey(id);
    await this.disk.put(key, bytes, {
      contentType: PHOTO_TYPE,
      cacheControl: IMMUTABLE,
    });
    try {
      await this.prisma.mediaFile.create({
        data: {
          id,
          name: `${mediaId}.webp`,
          key,
          contentType: PHOTO_TYPE,
          kind: 'IMAGE',
          size: bytes.length,
          originalSize: bytes.length,
          width: announced.width,
          height: announced.height,
        },
      });
    } catch (error) {
      // Confirmed twice at once: the same file under the same key.
      if (!isUniqueViolation(error)) throw error;
    }
    await this.redis.del(announcedKey(id), bytesKey(id));
    // What stays behind is removed by the daily upkeep.
    if (this.direct)
      await this.disk.delete(pendingKey(id)).catch(() => undefined);
    return answer(mediaId, announced.width, announced.height);
  }

  /** The bytes of a photo, as the storefront's /api/media/:id asks for them. */
  async read(mediaId: string) {
    const fileId = toFileId(mediaId);
    const file = fileId
      ? await this.prisma.mediaFile.findUnique({ where: { id: fileId } })
      : null;
    if (file?.contentType !== PHOTO_TYPE) throw notFound('No such photo.');
    const { body } = await this.disk.get(file.key);
    return {
      contentType: PHOTO_TYPE,
      data: (await buffer(body)).toString('base64'),
    };
  }

  private async uploadTo(fileId: string, bytes: number) {
    if (!this.direct)
      return {
        // The storefront's own route, which passes the bytes on to `receive`: the storage doesn't
        // have to be reachable from browsers.
        url: `/admin/api/media/${toMediaId(fileId)}/upload`,
        method: 'PUT',
        headers: { 'Content-Type': PHOTO_TYPE },
      };
    const { url, method } = await this.disk.signedUpload(pendingKey(fileId), {
      contentType: PHOTO_TYPE,
      contentLength: bytes,
      expiresIn: UPLOAD_TTL,
    });
    // The length is signed too, but browsers send it by themselves and refuse to be told.
    return { url, method, headers: { 'Content-Type': PHOTO_TYPE } };
  }

  /** The bytes that arrived for an announced photo. */
  private async uploaded(fileId: string, announced: Announced) {
    if (!this.direct) {
      const data = await this.redis.get(bytesKey(fileId));
      if (!data) throw noUpload();
      return Buffer.from(data, 'base64');
    }
    try {
      const { body } = await this.disk.get(pendingKey(fileId));
      const bytes = await buffer(body);
      await assertAnnounced(bytes, announced);
      return bytes;
    } catch (error) {
      if (error instanceof StorageFileNotFoundError) throw noUpload();
      throw error;
    }
  }

  private async find(mediaId: string) {
    const fileId = toFileId(mediaId);
    const announced = fileId
      ? await this.redis.getJson<Announced>(announcedKey(fileId))
      : null;
    if (!fileId || !announced) throw noUpload();
    return { fileId, announced };
  }
}

const answer = (mediaId: string, width: number, height: number) => ({
  mediaId,
  url: photoUrl({ mediaId, src: null }),
  width,
  height,
});
