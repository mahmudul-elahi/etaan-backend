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
import {
  endingOf,
  isPhotoType,
  PHOTO_TYPES,
  photoKey,
  photoUrl,
  proxyUrl,
  type PhotoType,
} from '../catalog/product-facts.js';
import {
  IMMUTABLE,
  MEDIA_DISK,
  PENDING_PREFIX,
} from '../media/media-storage.js';
import { toFileId, toMediaId } from '../media/media-id.js';

const UPLOAD_TTL = 15 * 60_000;
/** The console shrinks photos before it sends them. */
export const MAX_BYTES = 3 * 1024 * 1024;
const MAX_SIDE = 2400;

const side = z.int().min(1).max(MAX_SIDE);
/** PNG is for the logo and the tab icon: products and pages take WebP only. */
const contentType = z.enum(PHOTO_TYPES);
export const uploadRequestSchema = z.object({
  contentType,
  bytes: z.int().min(1).max(MAX_BYTES),
  width: side,
  height: side,
});
export const uploadBytesSchema = z.object({
  contentType,
  data: z.base64(),
});

type Announced = z.output<typeof uploadRequestSchema>;

const announcedKey = (fileId: string) => `store:photo:${fileId}`;
const bytesKey = (fileId: string) => `store:photo:${fileId}:bytes`;
/** Where a browser puts a photo itself (MEDIA_DIRECT_UPLOAD), until it is confirmed. */
const pendingKey = (fileId: string, type: PhotoType) =>
  `${PENDING_PREFIX}${fileId}.${endingOf(type)}`;

const noUpload = () => notFound('This upload does not exist.');

/** The bytes have to be the picture that was announced, and really decode as one. */
async function assertAnnounced(bytes: Buffer, announced: Announced) {
  const isIt = await sharp(bytes)
    .metadata()
    .then(async ({ format, width, height }) => {
      if (
        format !== endingOf(announced.contentType) ||
        bytes.length !== announced.bytes ||
        width !== announced.width ||
        height !== announced.height
      )
        return false;
      // Only now: a small PNG can be a huge picture.
      await sharp(bytes).stats();
      return true;
    })
    .catch(() => false);
  if (!isIt)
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

  /** @param path where our route `receive` is on the shop's address */
  async announce(photo: Announced, path: string) {
    const fileId = randomUUID();
    await this.redis.setJson(announcedKey(fileId), photo, UPLOAD_TTL);
    const mediaId = toMediaId(fileId);
    return {
      mediaId,
      upload: await this.uploadTo(fileId, photo, path),
      expiresAt: new Date(Date.now() + UPLOAD_TTL).toISOString(),
    };
  }

  /** The bytes, from the browser or passed on by the storefront's server. */
  async receive(mediaId: string, bytes: Buffer): Promise<void> {
    const { fileId, announced } = await this.find(mediaId);
    await assertAnnounced(bytes, announced);
    await this.redis.set(
      bytesKey(fileId),
      bytes.toString('base64'),
      UPLOAD_TTL,
    );
  }

  /** Keeps the photo. From here on it can be put on a product. Asking twice is fine. */
  async confirm(mediaId: string) {
    const before = await this.kept(mediaId);
    if (before) return before;

    let upload: { fileId: string; announced: Announced };
    let bytes: Buffer;
    try {
      upload = await this.find(mediaId);
      bytes = await this.uploaded(upload.fileId, upload.announced);
    } catch (error) {
      // Confirmed twice at once: the other call may have kept it and cleaned up since we looked.
      const meanwhile = await this.kept(mediaId);
      if (meanwhile) return meanwhile;
      throw error;
    }
    const { fileId: id, announced } = upload;
    const { contentType: type, width, height } = announced;
    const key = photoKey(id, type);
    await this.disk.put(key, bytes, {
      contentType: type,
      cacheControl: IMMUTABLE,
    });
    try {
      await this.prisma.mediaFile.create({
        data: {
          id,
          name: `${mediaId}.${endingOf(type)}`,
          key,
          contentType: type,
          kind: 'IMAGE',
          size: bytes.length,
          originalSize: bytes.length,
          width,
          height,
        },
      });
    } catch (error) {
      // Confirmed twice at once: the same file under the same key.
      if (!isUniqueViolation(error)) throw error;
    }
    await this.redis.del(announcedKey(id), bytesKey(id));
    // What stays behind is removed by the daily upkeep.
    if (this.direct)
      await this.disk.delete(pendingKey(id, type)).catch(() => undefined);
    return answer(mediaId, { contentType: type, width, height });
  }

  async read(
    mediaId: string,
  ): Promise<{ contentType: PhotoType; bytes: Buffer }> {
    const fileId = toFileId(mediaId);
    const file = fileId
      ? await this.prisma.mediaFile.findUnique({ where: { id: fileId } })
      : null;
    if (!file || !isPhotoType(file.contentType))
      throw notFound('No such photo.');
    const { body } = await this.disk.get(file.key);
    return { contentType: file.contentType, bytes: await buffer(body) };
  }

  private async uploadTo(
    fileId: string,
    { bytes, contentType: type }: Announced,
    path: string,
  ) {
    if (!this.direct)
      return {
        // Not the storage's address: it doesn't have to be reachable from browsers.
        url: `${path}/${toMediaId(fileId)}/upload`,
        method: 'PUT',
        headers: { 'Content-Type': type },
      };
    const { url, method } = await this.disk.signedUpload(
      pendingKey(fileId, type),
      { contentType: type, contentLength: bytes, expiresIn: UPLOAD_TTL },
    );
    // The length is signed too, but browsers send it by themselves and refuse to be told.
    return { url, method, headers: { 'Content-Type': type } };
  }

  /** The answer for a photo that is confirmed already. */
  private async kept(mediaId: string) {
    const fileId = toFileId(mediaId);
    const saved = fileId
      ? await this.prisma.mediaFile.findUnique({ where: { id: fileId } })
      : null;
    return saved?.width && saved.height
      ? answer(mediaId, {
          contentType: saved.contentType,
          width: saved.width,
          height: saved.height,
        })
      : null;
  }

  /** The bytes that arrived for an announced photo. */
  private async uploaded(fileId: string, announced: Announced) {
    if (!this.direct) {
      const data = await this.redis.get(bytesKey(fileId));
      if (!data) throw noUpload();
      return Buffer.from(data, 'base64');
    }
    try {
      const { body } = await this.disk.get(
        pendingKey(fileId, announced.contentType),
      );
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

const answer = (
  mediaId: string,
  {
    contentType: type,
    width,
    height,
  }: { contentType: string; width: number; height: number },
) => ({
  mediaId,
  url:
    type === 'image/webp'
      ? photoUrl({ mediaId, src: null })
      : proxyUrl(mediaId),
  width,
  height,
});
