import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  InjectDisk,
  type StorageDisk,
  type StoredUpload,
} from '@nestjs/storage';
import type { Env } from '../../core/config/env.validation.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import type { MediaFile, Prisma } from '../../generated/prisma/client.js';
import type { ListFilesQuery, UpdateFileDto } from './dto/media.schemas.js';
import { ImageOptimizer } from './image-optimizer.service.js';
import { MediaFoldersService } from './media-folders.service.js';
import { MEDIA_DISK } from './media-storage.js';
import {
  cleanFileName,
  isOptimizableImage,
  mediaKind,
  withExtension,
} from './media-types.js';

/** Stored files never change at their key, so browsers and CDNs may keep them for a year. */
const IMMUTABLE = 'public, max-age=31536000, immutable';

@Injectable()
export class MediaFilesService {
  private readonly logger = new Logger(MediaFilesService.name);
  private readonly publicUrl: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly folders: MediaFoldersService,
    private readonly optimizer: ImageOptimizer,
    @InjectDisk(MEDIA_DISK) private readonly disk: StorageDisk,
    config: ConfigService<Env, true>,
  ) {
    this.publicUrl = config.get('MEDIA_PUBLIC_URL', { infer: true });
  }

  /**
   * Records uploads that the upload engine already stored, converting images to WebP.
   * On failure, deletes everything this request stored, so nothing is left behind.
   */
  async createFromUploads(
    uploads: StoredUpload[],
    folderId: string | null,
    uploadedById: string,
  ) {
    const stored = uploads.map((upload) => upload.key);
    try {
      if (folderId) await this.folders.assertExists(folderId);
      const created: MediaFile[] = [];
      for (const upload of uploads) {
        const { data, keys } = await this.prepare(upload);
        stored.push(...keys);
        created.push(
          await this.prisma.mediaFile.create({
            data: { ...data, folderId, uploadedById },
          }),
        );
      }
      return created.map((file) => this.toResponse(file));
    } catch (error) {
      await this.disk.delete([...new Set(stored)]).catch(() => undefined);
      throw error;
    }
  }

  async list({ folderId, kind, search, page, limit }: ListFilesQuery) {
    const where: Prisma.MediaFileWhereInput = {
      ...(folderId !== undefined && { folderId }),
      ...(kind && { kind }),
      ...(search && { name: { contains: search, mode: 'insensitive' } }),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.mediaFile.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.mediaFile.count({ where }),
    ]);
    return {
      items: items.map((file) => this.toResponse(file)),
      total,
      page,
      limit,
    };
  }

  async get(id: string) {
    return this.toResponse(await this.find(id));
  }

  async update(id: string, { name, folderId }: UpdateFileDto) {
    const file = await this.find(id);
    if (folderId) await this.folders.assertExists(folderId);
    const updated = await this.prisma.mediaFile.update({
      where: { id: file.id },
      data: {
        ...(name !== undefined && { name: cleanFileName(name) }),
        ...(folderId !== undefined && { folderId }),
      },
    });
    return this.toResponse(updated);
  }

  async delete(id: string) {
    const file = await this.find(id);
    await this.prisma.mediaFile.delete({ where: { id: file.id } });
    // The row goes first: a file the database no longer lists is harmless, a listed file that's gone isn't.
    await this.disk
      .delete([file.key, ...(file.thumbnailKey ? [file.thumbnailKey] : [])])
      .catch((error: unknown) => {
        this.logger.warn(`Could not delete ${file.key} from storage`, {
          error: (error as Error).message,
        });
      });
  }

  private async find(id: string) {
    const file = await this.prisma.mediaFile.findUnique({ where: { id } });
    if (!file) throw new NotFoundException('File not found');
    return file;
  }

  /** The row for an upload; images become WebP plus a thumbnail. Returns the extra keys it stored. */
  private async prepare(upload: StoredUpload) {
    const name = cleanFileName(upload.originalname);
    const base = {
      name,
      key: upload.key,
      thumbnailKey: null as string | null,
      contentType: upload.contentType,
      kind: mediaKind(upload.contentType),
      size: upload.size,
      originalSize: upload.size,
      width: null as number | null,
      height: null as number | null,
    };
    if (!isOptimizableImage(upload.contentType))
      return { data: base, keys: [] };

    let image;
    try {
      image = await this.optimizer.optimize(
        (await this.disk.get(upload.key)).body,
      );
    } catch (error) {
      // An image sharp can't decode (e.g. HEIC from some phones) is kept as uploaded.
      this.logger.warn(
        `Kept ${upload.key} as uploaded: could not optimize it`,
        { error: (error as Error).message },
      );
      return { data: base, keys: [] };
    }

    const stem = upload.key.replace(/\.[^./]*$/, '');
    const key = `${stem}.webp`;
    const thumbnailKey = `${stem}-thumb.webp`;
    const options = { contentType: 'image/webp', cacheControl: IMMUTABLE };
    await this.disk.put(key, image.webp, options);
    await this.disk.put(thumbnailKey, image.thumbnail, options);
    if (key !== upload.key) await this.disk.delete(upload.key);

    return {
      data: {
        ...base,
        name: withExtension(name, '.webp'),
        key,
        thumbnailKey,
        contentType: 'image/webp',
        kind: mediaKind('image/webp'),
        size: image.webp.length,
        width: image.width,
        height: image.height,
      },
      keys: [key, thumbnailKey],
    };
  }

  private toResponse({
    key,
    thumbnailKey,
    uploadedById: _uploadedBy,
    ...file
  }: MediaFile) {
    return {
      ...file,
      url: `${this.publicUrl}/${key}`,
      thumbnailUrl: thumbnailKey ? `${this.publicUrl}/${thumbnailKey}` : null,
    };
  }
}
