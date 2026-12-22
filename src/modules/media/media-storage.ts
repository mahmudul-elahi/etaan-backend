import { resolve } from 'node:path';
import {
  LocalDisk,
  S3Disk,
  StorageModule,
  type StorageDisk,
} from '@nestjs/storage';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../core/config/env.validation.js';

/** The storage disk media files live on. */
export const MEDIA_DISK = 'media';

/** Files are stored under this prefix, e.g. files/<uuid>.webp. Keys are random and never reused. */
export const FILES_PREFIX = 'files/';

/** Photos a browser put in the bucket itself, until they are confirmed. */
export const PENDING_PREFIX = 'pending/';

/** Stored files never change at their key, so browsers and CDNs may keep them for a year. */
export const IMMUTABLE = 'public, max-age=31536000, immutable';

/** A key without its extension, for the keys derived from it: files/<uuid>.png → files/<uuid>. */
export const keyStem = (key: string) => key.replace(/\.[^./]*$/, '');

function createMediaDisk(config: ConfigService<Env, true>): StorageDisk {
  if (config.get('MEDIA_DISK', { infer: true }) === 's3') {
    return new S3Disk({
      bucket: config.get('S3_BUCKET', { infer: true })!,
      region: config.get('S3_REGION', { infer: true }),
      endpoint: config.get('S3_ENDPOINT', { infer: true }),
      forcePathStyle: config.get('S3_FORCE_PATH_STYLE', { infer: true }),
      credentials: {
        accessKeyId: config.get('S3_ACCESS_KEY_ID', { infer: true })!,
        secretAccessKey: config.get('S3_SECRET_ACCESS_KEY', { infer: true })!,
      },
    });
  }
  return new LocalDisk({
    root: resolve(config.get('MEDIA_LOCAL_ROOT', { infer: true })),
  });
}

export const MediaStorageModule = StorageModule.forRootAsync({
  inject: [ConfigService],
  useFactory: (config: ConfigService<Env, true>) => ({
    default: MEDIA_DISK,
    disks: { [MEDIA_DISK]: createMediaDisk(config) },
  }),
});
