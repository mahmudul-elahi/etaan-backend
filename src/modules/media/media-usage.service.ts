import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service.js';

/** What uses a media file: e.g. `{ entityType: 'product', entityId: product.id, field: 'gallery' }`. */
export interface MediaOwner {
  entityType: string;
  entityId: string;
  /** Which of the entity's fields, when it has several (cover, gallery). Default: none. */
  field?: string;
}

/**
 * Records which media files other parts of the app use, so a file in use isn't deleted by
 * accident (deleting one then needs `force`). Feature modules import MediaModule and call:
 *
 * ```ts
 * // after saving a product with its images
 * await this.mediaUsage.set({ entityType: 'product', entityId: product.id, field: 'gallery' }, dto.imageIds);
 * // after deleting the product
 * await this.mediaUsage.clear({ entityType: 'product', entityId: product.id });
 * ```
 */
@Injectable()
export class MediaUsageService {
  constructor(private readonly prisma: PrismaService) {}

  /** Makes `fileIds` the files this owner (and field) uses, replacing the previous list. */
  async set(owner: MediaOwner, fileIds: string[]): Promise<void> {
    const ids = [...new Set(fileIds)];
    const field = owner.field ?? '';
    await this.prisma.$transaction(async (tx) => {
      const found = await tx.mediaFile.count({ where: { id: { in: ids } } });
      if (found !== ids.length)
        throw new BadRequestException('Some media files do not exist');
      await tx.mediaUsage.deleteMany({
        where: {
          entityType: owner.entityType,
          entityId: owner.entityId,
          field,
        },
      });
      await tx.mediaUsage.createMany({
        data: ids.map((mediaFileId) => ({
          mediaFileId,
          entityType: owner.entityType,
          entityId: owner.entityId,
          field,
        })),
      });
    });
  }

  /** Forgets everything this owner uses (all fields, unless one is given). */
  async clear(owner: MediaOwner): Promise<void> {
    await this.prisma.mediaUsage.deleteMany({
      where: {
        entityType: owner.entityType,
        entityId: owner.entityId,
        ...(owner.field !== undefined && { field: owner.field }),
      },
    });
  }
}
