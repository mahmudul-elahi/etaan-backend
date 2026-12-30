import { randomUUID } from 'node:crypto';
import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MulterModule } from '@nestjs/platform-express';
import { getDiskToken, uploadToDisk, type StorageDisk } from '@nestjs/storage';
import type { Env } from '../../core/config/env.validation.js';
import { AdminMediaFilesController } from './admin-media-files.controller.js';
import { AdminMediaFoldersController } from './admin-media-folders.controller.js';
import { withChecksum } from './checksum-upload.js';
import { ImageOptimizer } from './image-optimizer.service.js';
import { MediaFilesService } from './media-files.service.js';
import { MediaFoldersService } from './media-folders.service.js';
import { MEDIA_QUEUE, MediaQueue } from './media-queue.js';
import {
  FILES_PREFIX,
  IMMUTABLE,
  MEDIA_DISK,
  MediaStorageModule,
} from './media-storage.js';
import { detectMediaType } from './media-types.js';
import { MediaUsageService } from './media-usage.service.js';
import { PublicMediaController } from './public-media.controller.js';
import { VideoProcessor } from './video-processor.service.js';

/**
 * Media library. Admins: /admin/media/folders and /admin/media/files (upload, list, rename, move,
 * bulk actions, stats). Everyone: /public/media/files/<name>, the files themselves.
 * Other modules import it for MediaUsageService, to record which files they use.
 */
@Module({
  imports: [
    MediaStorageModule,
    BullModule.registerQueue({ name: MEDIA_QUEUE }),
    // Uploads stream straight to the media disk; the type is detected from the bytes, never the
    // client's claim, and each file's SHA-256 is computed on the way, to spot duplicates.
    MulterModule.registerAsync({
      inject: [ConfigService, getDiskToken(MEDIA_DISK)],
      useFactory: (config: ConfigService<Env, true>, disk: StorageDisk) => ({
        storage: withChecksum(
          uploadToDisk({
            disk,
            key: (file) => `${FILES_PREFIX}${randomUUID()}${file.extension}`,
            detectContentType: detectMediaType,
            cacheControl: IMMUTABLE,
          }),
        ),
        limits: {
          fileSize:
            config.get('MEDIA_MAX_FILE_MB', { infer: true }) * 1024 * 1024,
          files: config.get('MEDIA_MAX_FILES_PER_UPLOAD', { infer: true }),
          fields: 5,
          fieldSize: 1024,
        },
      }),
    }),
  ],
  controllers: [
    AdminMediaFoldersController,
    AdminMediaFilesController,
    PublicMediaController,
  ],
  providers: [
    MediaFilesService,
    MediaFoldersService,
    ImageOptimizer,
    VideoProcessor,
    MediaQueue,
    MediaUsageService,
  ],
  // VideoProcessor is for MediaWorkerModule; MediaQueue also takes the home page's videos.
  exports: [
    ImageOptimizer,
    MediaFilesService,
    MediaQueue,
    MediaUsageService,
    VideoProcessor,
  ],
})
export class MediaModule {}
