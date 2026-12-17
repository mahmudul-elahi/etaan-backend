import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDisk, type StorageDisk } from '@nestjs/storage';
import type { Env } from '../../core/config/env.validation.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import type { MediaFile, Prisma } from '../../generated/prisma/client.js';
import { MediaKind, MediaStatus } from '../../generated/prisma/enums.js';
import type { ChecksummedUpload } from './checksum-upload.js';
import type { ListFilesQuery, UpdateFileDto } from './dto/media.schemas.js';
import { ImageOptimizer } from './image-optimizer.service.js';
import { IMMUTABLE, MEDIA_DISK, keyStem } from './media-storage.js';
import {
  cleanFileName,
  isOptimizableImage,
  mediaKind,
  withExtension,
} from './media-types.js';
import { MediaQueue } from './media-queue.js';
import { VideoProcessor } from './video-processor.service.js';
import { pageArgs, paginated } from '../../core/pagination/pagination.js';

const withUsageCount = { _count: { select: { usages: true } } } as const;
type FileWithCount = MediaFile & { _count?: { usages: number } };

/** Every storage key a file occupies. */
const keysOf = (file: Pick<MediaFile, 'key' | 'thumbnailKey' | 'posterKey'>) =>
  [file.key, file.thumbnailKey, file.posterKey].filter((key): key is string =>
    Boolean(key),
  );

@Injectable()
export class MediaFilesService {
  private readonly logger = new Logger(MediaFilesService.name);
  private readonly publicUrl: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly optimizer: ImageOptimizer,
    private readonly videos: VideoProcessor,
    private readonly queue: MediaQueue,
    @InjectDisk(MEDIA_DISK) private readonly disk: StorageDisk,
    config: ConfigService<Env, true>,
  ) {
    this.publicUrl = config.get('MEDIA_PUBLIC_URL', { infer: true });
  }

  /**
   * Records uploads that the upload engine already stored. A file already in the library (same
   * bytes) isn't stored twice: the existing one comes back with `duplicate: true`. Images become
   * WebP; videos and audio are handed to the background processor. On failure, deletes everything
   * this request stored, so nothing is left behind.
   */
  async createFromUploads(
    uploads: ChecksummedUpload[],
    folderId: string | null,
    uploadedById: string,
  ) {
    const stored = uploads.map((upload) => upload.key);
    const results: (ReturnType<MediaFilesService['toResponse']> & {
      duplicate: boolean;
    })[] = [];
    const toProcess: string[] = [];
    try {
      if (folderId) await this.assertFolder(folderId);
      for (const upload of uploads) {
        const existing = await this.prisma.mediaFile.findFirst({
          where: {
            checksum: upload.checksum,
            status: { not: MediaStatus.FAILED },
          },
          include: withUsageCount,
          orderBy: { createdAt: 'asc' },
        });
        if (existing) {
          await this.disk.delete(upload.key);
          results.push({ ...this.toResponse(existing), duplicate: true });
          continue;
        }
        const { data, keys } = await this.prepare(upload);
        stored.push(...keys);
        const status = this.videos.handles(data.kind)
          ? MediaStatus.PROCESSING
          : MediaStatus.READY;
        const file = await this.prisma.mediaFile.create({
          data: {
            ...data,
            checksum: upload.checksum,
            status,
            folderId,
            uploadedById,
          },
          include: withUsageCount,
        });
        if (status === MediaStatus.PROCESSING) toProcess.push(file.id);
        results.push({ ...this.toResponse(file), duplicate: false });
      }
    } catch (error) {
      await this.disk.delete([...new Set(stored)]).catch(() => undefined);
      throw error;
    }
    for (const id of toProcess) await this.queue.processVideo(id);
    return results;
  }

  async list({
    folderId,
    kind,
    status,
    search,
    sortBy,
    sortOrder,
    ...page
  }: ListFilesQuery) {
    const where: Prisma.MediaFileWhereInput = {
      ...(folderId !== undefined && { folderId }),
      ...(kind && { kind }),
      ...(status && { status }),
      ...(search && {
        OR: [
          { name: { contains: search, mode: 'insensitive' } },
          { altText: { contains: search, mode: 'insensitive' } },
        ],
      }),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.mediaFile.findMany({
        where,
        include: withUsageCount,
        // id last, so pages don't shuffle between equal values.
        orderBy: [{ [sortBy]: sortOrder }, { id: sortOrder }],
        ...pageArgs(page),
      }),
      this.prisma.mediaFile.count({ where }),
    ]);
    return paginated(
      items.map((file) => this.toResponse(file)),
      total,
      page,
    );
  }

  /** One file, with where it's used. */
  async get(id: string) {
    const file = await this.prisma.mediaFile.findUnique({
      where: { id },
      include: {
        ...withUsageCount,
        usages: {
          select: { entityType: true, entityId: true, field: true },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!file) throw new NotFoundException('File not found');
    const { usages, ...rest } = file;
    return { ...this.toResponse(rest), usages };
  }

  async update(
    id: string,
    { name, folderId, altText, caption }: UpdateFileDto,
  ) {
    await this.findOrThrow([id]);
    if (folderId) await this.assertFolder(folderId);
    const updated = await this.prisma.mediaFile.update({
      where: { id },
      data: {
        ...(name !== undefined && { name: cleanFileName(name) }),
        ...(folderId !== undefined && { folderId }),
        ...(altText !== undefined && { altText }),
        ...(caption !== undefined && { caption }),
      },
      include: withUsageCount,
    });
    return this.toResponse(updated);
  }

  /** Moves files into a folder (null: the top level). All or nothing. */
  async move(ids: string[], folderId: string | null) {
    await this.findOrThrow(ids);
    if (folderId) await this.assertFolder(folderId);
    const { count } = await this.prisma.mediaFile.updateMany({
      where: { id: { in: ids } },
      data: { folderId },
    });
    return { moved: count };
  }

  /**
   * Deletes files from the library and from storage. Files that something uses (see
   * MediaUsageService) are refused unless `force`, which also forgets those usages.
   */
  async delete(ids: string[], { force = false } = {}) {
    const files = await this.findOrThrow(ids);
    await this.remove(files, force);
    return { deleted: files.length };
  }

  /** Deletes these files; for folder deletion too. Refuses files in use unless `force`. */
  async remove(files: MediaFile[], force: boolean) {
    if (files.length === 0) return;
    const ids = files.map((file) => file.id);
    if (!force) {
      const inUse = await this.prisma.mediaUsage.findMany({
        where: { mediaFileId: { in: ids } },
        select: { mediaFile: { select: { name: true } } },
        distinct: ['mediaFileId'],
        take: 5,
      });
      if (inUse.length > 0) {
        const names = inUse
          .map((usage) => `"${usage.mediaFile.name}"`)
          .join(', ');
        throw new ConflictException(
          `In use, so not deleted: ${names}. Remove them where they're used, or delete with force=true.`,
        );
      }
    }
    // Rows first (usages cascade): a stored file nothing lists is harmless, a listed file that's gone isn't.
    await this.prisma.mediaFile.deleteMany({ where: { id: { in: ids } } });
    await this.disk.delete(files.flatMap(keysOf)).catch((error: unknown) => {
      this.logger.warn(
        `Could not delete ${files.length} file(s) from storage`,
        { error: (error as Error).message },
      );
    });
  }

  /** Totals for a dashboard: files and bytes by kind, and what optimizing saved. */
  async stats() {
    const [byKind, folders] = await this.prisma.$transaction([
      this.prisma.mediaFile.groupBy({
        by: ['kind'],
        orderBy: { kind: 'asc' },
        _count: { _all: true },
        _sum: { size: true, originalSize: true },
      }),
      this.prisma.mediaFolder.count(),
    ]);
    const kinds = Object.fromEntries(
      Object.values(MediaKind).map((kind) => {
        const row = byKind.find((entry) => entry.kind === kind);
        const count =
          typeof row?._count === 'object' ? (row._count._all ?? 0) : 0;
        return [kind, { count, size: row?._sum?.size ?? 0 }];
      }),
    ) as Record<MediaKind, { count: number; size: number }>;
    const totalSize = byKind.reduce(
      (sum, row) => sum + (row._sum?.size ?? 0),
      0,
    );
    const totalOriginalSize = byKind.reduce(
      (sum, row) => sum + (row._sum?.originalSize ?? 0),
      0,
    );
    return {
      files: Object.values(kinds).reduce((sum, kind) => sum + kind.count, 0),
      folders,
      totalSize,
      totalOriginalSize,
      savedSize: Math.max(0, totalOriginalSize - totalSize),
      byKind: kinds,
    };
  }

  private async findOrThrow(ids: string[]) {
    const unique = [...new Set(ids)];
    const files = await this.prisma.mediaFile.findMany({
      where: { id: { in: unique } },
    });
    if (files.length !== unique.length) {
      const found = new Set(files.map((file) => file.id));
      const missing = unique.filter((id) => !found.has(id));
      throw new NotFoundException(
        missing.length === 1 && unique.length === 1
          ? 'File not found'
          : `Files not found: ${missing.join(', ')}`,
      );
    }
    return files;
  }

  private async assertFolder(id: string) {
    if ((await this.prisma.mediaFolder.count({ where: { id } })) === 0)
      throw new NotFoundException('Folder not found');
  }

  /** The row for an upload; images become WebP plus a thumbnail. Returns the extra keys it stored. */
  private async prepare(upload: ChecksummedUpload) {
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

    const stem = keyStem(upload.key);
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
    posterKey,
    checksum: _checksum,
    uploadedById: _uploadedBy,
    _count,
    ...file
  }: FileWithCount) {
    const url = (k: string | null) => (k ? `${this.publicUrl}/${k}` : null);
    return {
      ...file,
      url: url(key)!,
      thumbnailUrl: url(thumbnailKey),
      posterUrl: url(posterKey),
      usageCount: _count?.usages ?? 0,
    };
  }
}
