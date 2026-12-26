import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service.js';
import { newId } from '../../core/store-api/new-id.js';
import {
  badChoice,
  notFound,
  versionConflict,
} from '../../core/store-api/store-error.js';
import type { Prisma, SizeGuide } from '../../generated/prisma/client.js';
import { CatalogStore } from '../catalog/catalog.store.js';
import { sizeGuideRows } from '../catalog/size-guide.js';
import { freeCopyName, inUse, ItemKinds } from '../items/item-kinds.js';
import {
  AuditService,
  changedFields,
  type Actor,
} from '../staff/audit.service.js';
import type {
  SizeGuideCreate,
  SizeGuideInput,
} from './content-admin.schemas.js';

type Tx = Prisma.TransactionClient;

const withCategories = {
  categories: { select: { path: true }, orderBy: { position: 'asc' } },
} satisfies Prisma.SizeGuideInclude;
type FullGuide = Prisma.SizeGuideGetPayload<{ include: typeof withCategories }>;

const asEntity = ({ id, title }: SizeGuide) => ({
  type: 'sizeGuide',
  id,
  label: title,
});

const toAnswer = (guide: FullGuide) => ({
  id: guide.id,
  title: guide.title,
  diagram: guide.diagram,
  ...sizeGuideRows.parse(guide),
  categoryIds: guide.categories.map(({ path }) => path),
  version: guide.version,
});

/** The tables of measurements as staff edit them. */
@Injectable()
export class SizeGuidesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogStore,
    private readonly audit: AuditService,
    kinds: ItemKinds,
  ) {
    kinds.register<SizeGuide>({
      kind: 'size-guides',
      area: 'content',
      entityType: 'sizeGuide',
      inCatalogue: true,
      table: (tx) => tx.sizeGuide,
      nameOf: ({ title }) => title,
      copy: async (tx, guide) =>
        tx.sizeGuide.create({
          data: {
            ...(await newGuide(tx)),
            title: await freeCopyName(
              guide.title,
              80,
              async (title) =>
                (await tx.sizeGuide.count({
                  where: { title, deletedAt: null },
                })) > 0,
            ),
            diagram: guide.diagram,
            measurements: guide.measurements as Prisma.InputJsonValue,
            sizes: guide.sizes as Prisma.InputJsonValue,
          },
        }),
      assertDeletable: async (tx, guide) => {
        const categories = await tx.category.findMany({
          where: { sizeGuideId: guide.id },
          select: { path: true, name: true },
        });
        if (categories.length > 0)
          throw inUse(
            categories.map(({ path, name }) => ({
              kind: 'categories',
              id: path,
              label: name,
            })),
          );
        // The usual guide of a size set: every product of that set shows it.
        if (!guide.sizeSetId) return;
        const products = await tx.product.findMany({
          where: { sizeSet: guide.sizeSetId, deletedAt: null },
          select: { id: true, name: true },
          orderBy: { seq: 'asc' },
        });
        if (products.length > 0)
          throw inUse(
            products.map(({ id, name }) => ({
              kind: 'products',
              id,
              label: name,
            })),
          );
      },
    });
  }

  async list() {
    const guides = await this.prisma.sizeGuide.findMany({
      where: { deletedAt: null },
      orderBy: { position: 'asc' },
      select: { id: true, title: true },
    });
    return { items: guides };
  }

  async one(id: string) {
    return toAnswer(await load(this.prisma, id));
  }

  /** Starts as a copy: of everything, or of what is measured, with an empty row for each size. */
  create({ title, copyOf, sizeSet }: SizeGuideCreate, actor: Actor) {
    return this.catalog.write(async (tx) => {
      const source = await tx.sizeGuide.findUnique({ where: { id: copyOf } });
      if (!source || source.deletedAt) throw badChoice('copyOf');
      const set = sizeSet
        ? await tx.sizeSet.findUnique({ where: { id: sizeSet } })
        : null;
      if (sizeSet && !set) throw badChoice('sizeSet');
      const { measurements } = sizeGuideRows.parse(source);
      const guide = await tx.sizeGuide.create({
        data: {
          ...(await newGuide(tx)),
          title,
          diagram: source.diagram,
          measurements,
          sizes: set
            ? set.sizes.map((code) => ({ code, cm: measurements.map(() => 0) }))
            : (source.sizes as Prisma.InputJsonValue),
        },
        include: withCategories,
      });
      await this.audit.write(tx, actor, {
        action: 'created',
        entity: asEntity(guide),
      });
      return toAnswer(guide);
    });
  }

  /** A category has one guide at most: this one takes over those it names. */
  save(
    id: string,
    { version, categoryIds, ...input }: SizeGuideInput,
    actor: Actor,
  ) {
    return this.catalog.write(async (tx) => {
      const before = await load(tx, id);
      if (before.version !== version) throw versionConflict('size guide');
      const known = await tx.category.count({
        where: { path: { in: categoryIds }, kind: 'category' },
      });
      if (known !== categoryIds.length) throw badChoice('categoryIds');
      await tx.category.updateMany({
        where: { sizeGuideId: id, path: { notIn: categoryIds } },
        data: { sizeGuideId: null },
      });
      await tx.category.updateMany({
        where: { path: { in: categoryIds } },
        data: { sizeGuideId: id },
      });
      const after = await tx.sizeGuide.update({
        where: { id },
        data: { ...input, version: version + 1, updatedAt: new Date() },
        include: withCategories,
      });
      const shown = (guide: FullGuide) => {
        const {
          title,
          diagram,
          measurements,
          sizes,
          categoryIds: paths,
        } = toAnswer(guide);
        return {
          title,
          diagram,
          measurements: measurements.map(({ label }) => label),
          sizes: sizes.map(({ code, cm }) => `${code}: ${cm.join('/')}`),
          categories: paths,
        };
      };
      await this.audit.write(tx, actor, {
        action: 'updated',
        entity: asEntity(after),
        changes: changedFields(
          ['title', 'diagram', 'measurements', 'sizes', 'categories'],
          shown(before),
          shown(after),
        ),
      });
      return toAnswer(after);
    });
  }
}

async function load(db: Tx, id: string): Promise<FullGuide> {
  const guide = await db.sizeGuide.findUnique({
    where: { id },
    include: withCategories,
  });
  if (!guide || guide.deletedAt)
    throw notFound('This size guide does not exist.');
  return guide;
}

/** Last in the list, and no size set's usual guide. */
async function newGuide(tx: Tx) {
  const { _max: last } = await tx.sizeGuide.aggregate({
    _max: { position: true },
  });
  // With a dash: the shop only opens guides whose id is a slug, as "men-tops" is.
  const id = newId('szg').replace('_', '-');
  return { id, position: (last.position ?? 0) + 1 };
}
