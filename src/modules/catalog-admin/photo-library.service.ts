import { ConflictException, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../../core/database/prisma.service.js';
import {
  listOf,
  optional,
  paging,
  rowsOf,
  search,
} from '../../core/store-api/list-query.js';
import { notFound } from '../../core/store-api/store-error.js';
import type { MediaUsage, Prisma } from '../../generated/prisma/client.js';
import { photoUrl } from '../catalog/product-facts.js';
import { inUse } from '../items/item-kinds.js';
import { MediaFilesService } from '../media/media-files.service.js';
import { toFileId, toMediaId } from '../media/media-id.js';
import { AuditService, type Actor } from '../staff/audit.service.js';
import { PHOTO_TYPE } from './product-photos.js';

export const photoListSchema = z.object({
  /** Part of the name of what shows it, or of its description. */
  q: search,
  used: optional(z.enum(['yes', 'no'])),
  ...paging,
});
export type PhotoList = z.output<typeof photoListSchema>;

type Use = {
  type: 'product' | 'category' | 'content';
  id: string;
  label: string;
};

/** The console knows three kinds of use. An order's photo isn't one: the list leaves it out. */
const SHOWN_AS = new Map<string, Use['type']>([
  ['product', 'product'],
  ['category', 'category'],
  ['content', 'content'],
  ['discount', 'content'],
  ['flashSale', 'content'],
]);

/** Photos of products, categories and pages. Files of the media library's own API aren't here. */
const UPLOADED = {
  name: { startsWith: 'med_' },
  uploadedById: null,
  kind: 'IMAGE',
  contentType: PHOTO_TYPE,
} satisfies Prisma.MediaFileWhereInput;

/** Every photo staff uploaded, and where the shop shows it. */
@Injectable()
export class PhotoLibraryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: MediaFilesService,
    private readonly audit: AuditService,
  ) {}

  async list({ q, used, ...page }: PhotoList) {
    const where: Prisma.MediaFileWhereInput = {
      ...UPLOADED,
      ...(used && { usages: used === 'yes' ? { some: {} } : { none: {} } }),
      ...(q && { AND: await this.matching(q) }),
    };
    const [files, total] = await Promise.all([
      this.prisma.mediaFile.findMany({
        where,
        include: { usages: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...rowsOf(page),
      }),
      this.prisma.mediaFile.count({ where }),
    ]);
    const usesOf = await this.labelled(files.flatMap(({ usages }) => usages));
    const alts = await this.alts(files.map(({ id }) => toMediaId(id)));
    return listOf(
      files.map(({ id, width, height, altText, createdAt }) => {
        const mediaId = toMediaId(id);
        return {
          id: mediaId,
          url: photoUrl({ mediaId, src: null }),
          width: width ?? 0,
          height: height ?? 0,
          alt: altText ?? alts.get(mediaId) ?? '',
          uploadedAt: createdAt.toISOString(),
          uses: usesOf(id),
        };
      }),
      total,
      page,
    );
  }

  /** Only one that nothing shows. An order's photo counts, though the list doesn't name orders. */
  async delete(mediaId: string, actor: Actor): Promise<void> {
    const id = toFileId(mediaId);
    const file = id
      ? await this.prisma.mediaFile.findFirst({
          where: { id, ...UPLOADED },
          include: { usages: true },
        })
      : null;
    if (!file) throw notFound('This photo does not exist.');
    const { usages, ...row } = file;
    const refuse = async () => {
      const usesOf = await this.labelled(usages);
      return inUse(
        usesOf(row.id).map(({ type, ...use }) => ({ kind: type, ...use })),
      );
    };
    if (usages.length > 0) throw await refuse();
    await this.files.remove([row], false).catch(async (error: unknown) => {
      // Put on something a moment ago.
      throw error instanceof ConflictException ? await refuse() : error;
    });
    await this.audit.write(this.prisma, actor, {
      action: 'deleted',
      entity: { type: 'media', id: mediaId, label: 'Photo' },
    });
  }

  private async matching(q: string): Promise<Prisma.MediaFileWhereInput> {
    const contains = { contains: q, mode: 'insensitive' } as const;
    const [products, categories] = await Promise.all([
      this.prisma.product.findMany({
        where: {
          OR: [{ name: contains }, { photos: { some: { alt: contains } } }],
        },
        select: { id: true },
      }),
      this.prisma.category.findMany({
        where: { OR: [{ name: contains }, { imageAlt: contains }] },
        select: { path: true },
      }),
    ]);
    return {
      OR: [
        { altText: contains },
        {
          usages: {
            some: {
              OR: [
                {
                  entityType: 'product',
                  entityId: { in: products.map(({ id }) => id) },
                },
                {
                  entityType: 'category',
                  entityId: { in: categories.map(({ path }) => path) },
                },
              ],
            },
          },
        },
      ],
    };
  }

  /** The names of what uses these files, by file. */
  private async labelled(usages: MediaUsage[]) {
    const idsOf = (type: string) =>
      usages.flatMap(({ entityType, entityId }) =>
        entityType === type ? [entityId] : [],
      );
    const [products, categories, codes, sales] = await Promise.all([
      this.prisma.product.findMany({
        where: { id: { in: idsOf('product') } },
        select: { id: true, name: true },
      }),
      this.prisma.category.findMany({
        where: { path: { in: idsOf('category') } },
        select: { path: true, name: true },
      }),
      this.prisma.discount.findMany({
        where: { id: { in: idsOf('discount') } },
        select: { id: true, code: true },
      }),
      this.prisma.flashSale.findMany({
        where: { id: { in: idsOf('flashSale') } },
        select: { id: true, title: true },
      }),
    ]);
    const labels = new Map([
      ['content home', 'Home page'],
      ['content store', 'Shop logo'],
      ...products.map(({ id, name }) => [`product ${id}`, name] as const),
      ...categories.map(
        ({ path, name }) => [`category ${path}`, name] as const,
      ),
      ...codes.map(
        ({ id, code }) => [`discount ${id}`, `Coupon ${code}`] as const,
      ),
      ...sales.map(
        ({ id, title }) => [`flashSale ${id}`, `Flash sale ${title}`] as const,
      ),
    ]);
    return (fileId: string): Use[] =>
      usages.flatMap(({ mediaFileId, entityType, entityId }) => {
        const type = SHOWN_AS.get(entityType);
        if (mediaFileId !== fileId || !type) return [];
        const label = labels.get(`${entityType} ${entityId}`) ?? entityId;
        return [{ type, id: entityId, label }];
      });
  }

  /** What products and categories say these photos show. */
  private async alts(mediaIds: string[]): Promise<Map<string, string>> {
    const [photos, categories] = await Promise.all([
      this.prisma.productPhoto.findMany({
        where: { mediaId: { in: mediaIds } },
        select: { mediaId: true, alt: true },
      }),
      this.prisma.category.findMany({
        where: { imageMediaId: { in: mediaIds } },
        select: { imageMediaId: true, imageAlt: true },
      }),
    ]);
    return new Map([
      ...categories.map(
        ({ imageMediaId, imageAlt }) =>
          [imageMediaId ?? '', imageAlt ?? ''] as const,
      ),
      ...photos.map(({ mediaId, alt }) => [mediaId, alt] as const),
    ]);
  }
}
