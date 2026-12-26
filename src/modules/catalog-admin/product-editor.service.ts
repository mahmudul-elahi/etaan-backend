import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  badChoice,
  conflict,
  notFound,
  refused,
  StoreError,
  versionConflict,
} from '../../core/store-api/store-error.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import type { Prisma, Product } from '../../generated/prisma/client.js';
import { CatalogStore, productRows } from '../catalog/catalog.store.js';
import type { CatalogProduct } from '../catalog/catalog.types.js';
import { audienceOf, stockLines } from '../catalog/product-facts.js';
import { FINISHED } from '../orders/order-moves.js';
import { moveStock } from '../stock/stock-moves.js';
import {
  readOptions,
  sizesOf,
  type ShopOptions,
} from '../catalog/shop-options.js';
import {
  AuditService,
  changedFields,
  type Actor,
  type AuditRecord,
} from '../staff/audit.service.js';
import { ItemKinds, MAX_USES } from '../items/item-kinds.js';
import { assertMay } from '../staff/staff.guard.js';
import {
  categoryLabel,
  isDeletable,
  toAdminDetail,
} from './admin-product-views.js';
import { checkChoices, sizeSetFor } from './product-choices.js';
import { recordPhotoUse, resolvePhotos } from './product-photos.js';
import type {
  ProductBulk,
  ProductInput,
  ProductUpdate,
  QuickChange,
  StockUpdate,
} from './product.schemas.js';

type Tx = Prisma.TransactionClient;

export const productNotFound = () => notFound('This product does not exist.');
const slugTaken = () =>
  new StoreError(
    409,
    'SLUG_TAKEN',
    'Another product already uses this web address.',
  );

export const newProductId = () => `prd_${randomBytes(6).toString('hex')}`;

const MAX_SLUG = 120;
const MAX_NAME = 120;

/** What the history shows of a product. */
const AUDITED = [
  'name',
  'slug',
  'description',
  'status',
  'category',
  'ageGroup',
  'productType',
  'fit',
  'season',
  'colours',
  'sizes',
  'price',
  'compareAtPrice',
  'lowStockThreshold',
  'photos',
  'details',
  'care',
  'modelInfo',
  'publishAt',
  'barcodes',
] as const;

const auditView = (product: CatalogProduct) => ({
  ...product,
  category: product.categoryPath,
  ageGroup: product.ageGroupPath,
  // Which photo, on which colour: enough to see that they changed.
  photos: product.photos.map((photo) => `${photo.colour}:${photo.mediaId}`),
  modelInfo: product.modelSize
    ? `${product.modelSize}, ${product.modelHeightCm} cm`
    : null,
  publishAt: product.publishAt?.toISOString() ?? null,
  barcodes: product.skus
    .filter(({ barcode }) => barcode)
    .map(({ colour, size, barcode }) => `${colour} ${size}: ${barcode}`)
    .sort(),
});

export const asEntity = (product: Pick<CatalogProduct, 'id' | 'name'>) => ({
  type: 'product',
  id: product.id,
  label: product.name,
});

const dueAt = (now: Date) =>
  ({ status: 'draft', publishAt: { lte: now }, deletedAt: null }) as const;

/** Every change staff make to products. Each one is in the audit log, or didn't happen. */
@Injectable()
export class ProductEditorService {
  constructor(
    private readonly store: CatalogStore,
    private readonly audit: AuditService,
    private readonly prisma: PrismaService,
    kinds: ItemKinds,
  ) {
    kinds.register<Product>({
      kind: 'products',
      area: 'products',
      entityType: 'product',
      inCatalogue: true,
      table: (tx) => tx.product,
      nameOf: ({ name }) => name,
      assertDeletable: async (tx, { id, status }, staff) => {
        if (status === 'active') assertMay(staff, 'products.approve');
        const orders = await tx.order.findMany({
          where: {
            lines: { some: { productId: id } },
            status: { notIn: [...FINISHED] },
          },
          select: { id: true, number: true },
          orderBy: { placedAt: 'desc' },
          take: MAX_USES,
        });
        if (orders.length > 0)
          throw conflict(
            'OPEN_ORDERS',
            'An order that is not finished has it.',
            {
              uses: orders.map((order) => ({
                kind: 'orders',
                id: order.id,
                label: order.number,
              })),
            },
          );
      },
      assertRestorable: (tx, { id, slug }) => assertSlugFree(tx, slug, id),
      onPurge: (tx, { id }) => recordPhotoUse(tx, id, []),
    });
  }

  async create(input: ProductInput, actor: Actor) {
    const product = await this.store.write(async (tx) => {
      const options = await readOptions(tx);
      const sizeSet = checkChoices(
        input,
        await tx.category.findMany(),
        options,
      );
      const photos = await resolvePhotos(tx, input.photos);
      await assertSlugFree(tx, input.slug);
      const planned = planOf(input, null, new Date());
      const { id } = await tx.product.create({
        data: {
          ...columns(input, sizeSet, options),
          ...planned,
          id: newProductId(),
          everPublished: planned.status !== 'draft',
          photos: { createMany: { data: photos } },
        },
      });
      await syncSkus(tx, id, actor.staff.name);
      await saveBarcodes(tx, id, input.stock ?? []);
      await recordPhotoUse(tx, id, photos);
      const created = await load(tx, id);
      await this.audit.write(tx, actor, {
        action: 'created',
        entity: asEntity(created),
      });
      return created;
    });
    return toAdminDetail(product);
  }

  async update(id: string, { version, ...input }: ProductUpdate, actor: Actor) {
    const product = await this.store.write(async (tx) => {
      const before = await load(tx, id);
      const options = await readOptions(tx);
      const sizeSet = checkChoices(
        input,
        await tx.category.findMany(),
        options,
        before,
      );
      if (before.version !== version) throw versionConflict('product');
      await assertSlugFree(tx, input.slug, id);
      const photos = await resolvePhotos(tx, input.photos, before.photos);
      const now = new Date();
      const planned = planOf(input, before.publishAt, now);
      const firstTimeLive =
        planned.status === 'active' && !before.everPublished;
      await tx.product.update({
        where: { id },
        data: {
          ...columns(input, sizeSet, options),
          ...planned,
          version: { increment: 1 },
          updatedAt: now,
          ...(firstTimeLive && { publishedAt: now }),
          everPublished: before.everPublished || planned.status !== 'draft',
          formerSlugs: formerSlugs(before, input.slug),
          photos: { deleteMany: {}, createMany: { data: photos } },
        },
      });
      await syncSkus(tx, id, actor.staff.name);
      await saveBarcodes(tx, id, input.stock ?? []);
      await recordPhotoUse(tx, id, photos);
      const after = await load(tx, id);
      await this.audit.write(tx, actor, {
        action: before.status === after.status ? 'updated' : 'changedStatus',
        entity: asEntity(after),
        changes: changedFields(AUDITED, auditView(before), auditView(after)),
      });
      return after;
    });
    return toAdminDetail(product);
  }

  async remove(id: string, actor: Actor): Promise<void> {
    await this.store.write(async (tx) => {
      const product = await load(tx, id);
      if (!isDeletable(product))
        throw new StoreError(
          409,
          'NOT_DELETABLE',
          'Only drafts that were never published can be deleted.',
        );
      await tx.product.update({
        where: { id },
        data: { deletedAt: new Date(), deletedBy: actor.staff.name },
      });
      await this.audit.write(tx, actor, {
        action: 'deleted',
        entity: asEntity(product),
      });
    });
  }

  /** A draft with everything but the stock, the address and the history of the original. */
  async duplicate(id: string, actor: Actor) {
    const copy = await this.store.write(async (tx) => {
      const {
        seq: _seq,
        skus: _skus,
        photos,
        createdAt: _createdAt,
        updatedAt: _updatedAt,
        publishedAt: _publishedAt,
        salesRank: _salesRank,
        version: _version,
        publishAt: _publishAt,
        ...source
      } = await load(tx, id);
      const suffix = ' (copy)';
      const { id: copyId } = await tx.product.create({
        data: {
          ...source,
          id: newProductId(),
          name: `${source.name.slice(0, MAX_NAME - suffix.length)}${suffix}`,
          slug: await freeCopySlug(tx, source.slug),
          formerSlugs: [],
          status: 'draft',
          everPublished: false,
          photos: {
            createMany: {
              data: photos.map(
                ({ id: _id, productId: _of, ...photo }) => photo,
              ),
            },
          },
        },
      });
      await syncSkus(tx, copyId, actor.staff.name);
      await recordPhotoUse(tx, copyId, photos);
      const created = await load(tx, copyId);
      await this.audit.write(tx, actor, {
        action: 'created',
        entity: asEntity(created),
      });
      return created;
    });
    return toAdminDetail(copy);
  }

  /** Price, status and category, straight from the list. */
  async quick(
    id: string,
    { version, categoryId, ...input }: QuickChange,
    actor: Actor,
  ) {
    return this.store.write(async (tx) => {
      const before = await load(tx, id);
      if (before.version !== version) throw versionConflict('product');
      const now = new Date();
      const isNew = input.status !== before.status;
      if (input.status === 'active' && !isPictured(before))
        throw refused('INCOMPLETE', 'Every colour needs a photo first.');
      const category =
        categoryId === before.categoryPath
          ? {}
          : await this.movedTo(tx, before, categoryId);
      await tx.product.update({
        where: { id },
        data: {
          ...input,
          ...category,
          ...(isNew && input.status === 'active' && goLive(before, now)),
          ...(input.status !== 'draft' && {
            everPublished: true,
            publishAt: null,
          }),
          version: { increment: 1 },
          updatedAt: now,
        },
      });
      const after = await load(tx, id);
      await this.audit.write(tx, actor, {
        action: isNew ? 'changedStatus' : 'updated',
        entity: asEntity(after),
        changes: changedFields(AUDITED, auditView(before), auditView(after)),
      });
      return { id, slug: after.slug, version: after.version };
    });
  }

  /** Another category with the same sizes; one with others is a choice for the editor. */
  private async movedTo(tx: Tx, product: CatalogProduct, path: string) {
    const stays = audienceOf(product.categoryPath) === audienceOf(path);
    const ageGroupPath = stays ? product.ageGroupPath : null;
    const at = async (key: string | null) =>
      (key && (await tx.category.findUnique({ where: { path: key } }))) ||
      undefined;
    const sizeSet = sizeSetFor(await at(path), await at(ageGroupPath));
    if (!sizeSet) throw badChoice('categoryId');
    if (sizeSet !== product.sizeSet)
      throw refused('CATEGORY_SIZES', 'This category has other sizes.');
    return { categoryPath: path, ageGroupPath };
  }

  /** Drafts whose time has come. In the log under the name of whoever planned it. */
  async publishDue(): Promise<void> {
    const due = await this.prisma.product.count({ where: dueAt(new Date()) });
    if (due === 0) return;
    await this.store.write(async (tx) => {
      const now = new Date();
      const products = await tx.product.findMany({
        where: dueAt(now),
        include: productRows,
      });
      for (const product of products) {
        const planner = await tx.auditEntry.findFirst({
          where: { entityType: 'product', entityId: product.id },
          orderBy: [{ at: 'desc' }, { id: 'desc' }],
        });
        const live = isPictured(product);
        await tx.product.update({
          where: { id: product.id },
          data: {
            ...(live ? goLive(product, now) : { publishAt: null }),
            version: { increment: 1 },
            updatedAt: now,
          },
        });
        if (!live || !planner) continue;
        await this.audit.write(
          tx,
          {
            staff: {
              id: planner.actorId,
              name: planner.actorName,
              role: planner.actorRole,
            },
            roleName: planner.actorRoleName,
            ip: null,
            userAgent: null,
          },
          {
            action: 'changedStatus',
            entity: asEntity(product),
            changes: [
              { field: 'status', before: 'draft', after: 'active' },
              {
                field: 'publishAt',
                before: product.publishAt?.toISOString() ?? null,
                after: null,
              },
            ],
          },
        );
      }
    });
  }

  /** One action for up to 100 ticked products. Those it doesn't change are left out of the answer. */
  async bulk(body: ProductBulk, actor: Actor) {
    const changed = await this.store.write(async (tx) => {
      const categories = await tx.category.findMany();
      const options = await readOptions(tx);
      const categoryByPath = new Map(categories.map((c) => [c.path, c]));
      // Boys, Girls and Baby are age groups: products can't have one as their main category.
      if (
        body.action === 'setCategory' &&
        !sizeSetFor(categoryByPath.get(body.categoryId), undefined)
      )
        throw badChoice('categoryId');

      const products = await tx.product.findMany({
        where: { id: { in: body.ids }, deletedAt: null },
        include: productRows,
        orderBy: { seq: 'asc' },
      });
      const now = new Date();
      const records: AuditRecord[] = [];
      const updated: { id: string; slug: string }[] = [];
      for (const before of products) {
        const data = bulkChange(before, body, now, (path, ageGroup) => {
          const sizeSet = sizeSetFor(
            categoryByPath.get(path),
            categoryByPath.get(ageGroup ?? ''),
          );
          return sizeSet ? { sizeSet, sizes: sizesOf(options, sizeSet) } : null;
        });
        if (!data) continue;
        await tx.product.update({
          where: { id: before.id },
          data: { ...data, version: { increment: 1 }, updatedAt: now },
        });
        if ('sizes' in data) await syncSkus(tx, before.id, actor.staff.name);
        updated.push({ id: before.id, slug: before.slug });
        records.push(
          body.action === 'setCategory'
            ? {
                action: 'updated',
                entity: asEntity(before),
                changes: [
                  {
                    field: 'category',
                    before: categoryLabel(
                      { categoryByPath },
                      before.categoryPath,
                    ),
                    after: categoryLabel({ categoryByPath }, body.categoryId),
                  },
                ],
              }
            : {
                action: 'changedStatus',
                entity: asEntity(before),
                changes: [
                  {
                    field: 'status',
                    before: before.status,
                    after: body.action === 'publish' ? 'active' : 'archived',
                  },
                ],
              },
        );
      }
      await this.audit.write(tx, actor, ...records);
      return updated;
    });
    return { updated: changed };
  }

  /**
   * Sets counted stock. Every number comes with the one the editor saw: if any was sold or
   * changed meanwhile, nothing is saved. It isn't an edit of the product, so its version stays.
   */
  async setStock(id: string, { changes }: StockUpdate, actor: Actor) {
    const product = await this.store.write(async (tx) => {
      const before = await load(tx, id);
      const lines = stockLines(before);
      const now = (change: StockUpdate['changes'][number]) =>
        lines.find(
          (line) => line.colour === change.colour && line.size === change.size,
        )?.qty;
      if (changes.some((change) => now(change) === undefined))
        throw badChoice('changes');
      if (changes.some((change) => now(change) !== change.from))
        throw stockChanged();
      // Orders take their turn too (CatalogStore), so nothing sells in between.
      await moveStock(
        tx,
        changes.map(({ colour, size, from, to }) => ({
          productId: id,
          colour,
          size,
          change: to - from,
        })),
        { reason: 'correction', by: actor.staff.name },
      );
      await saveBarcodes(tx, id, changes);
      await this.audit.write(tx, actor, {
        action: 'changedStock',
        entity: asEntity(before),
        changes: changes
          .filter(({ from, to }) => from !== to)
          .map(({ colour, size, from, to }) => ({
            field: `stock ${colour} / ${size}`,
            before: String(from),
            after: String(to),
          })),
      });
      return load(tx, id);
    });
    return { stock: toAdminDetail(product).stock };
  }
}

export const stockChanged = () =>
  conflict(
    'STOCK_CHANGED',
    'Stock changed since the editor loaded it. Reload and try again.',
  );

/**
 * A draft can have a time at which it goes live; one that is over means now. Left out, a draft
 * keeps the time it had; anything but a draft has none.
 */
function planOf(
  { status, publishAt }: Pick<ProductInput, 'status' | 'publishAt'>,
  before: Date | null,
  now: Date,
) {
  if (status !== 'draft') return { status, publishAt: null };
  const at = publishAt === undefined ? before : publishAt;
  return at && at <= now
    ? { status: 'active' as const, publishAt: null }
    : { status, publishAt: at };
}

/** Every colour has a photo: without that a product can't be in the shop. */
export const isPictured = ({
  colours,
  photos,
}: Pick<CatalogProduct, 'colours' | 'photos'>) =>
  colours.every((colour) => photos.some((photo) => photo.colour === colour));

/** What changes when a product goes live. */
export const goLive = ({ everPublished }: CatalogProduct, now: Date) => ({
  status: 'active' as const,
  everPublished: true,
  publishAt: null,
  ...(!everPublished && { publishedAt: now }),
});

export async function load(tx: Tx, id: string): Promise<CatalogProduct> {
  const product = await tx.product.findUnique({
    where: { id },
    include: productRows,
  });
  if (!product || product.deletedAt) throw productNotFound();
  return product;
}

/** The editor's fields as columns. Sizes go in the order of their size set. */
const columns = (
  input: ProductInput,
  sizeSet: string,
  options: ShopOptions,
) => ({
  name: input.name,
  slug: input.slug,
  description: input.description,
  categoryPath: input.categoryId,
  ageGroupPath: input.ageGroup,
  productType: input.productType,
  fit: input.fit,
  season: input.season,
  colours: input.colours,
  sizeSet,
  sizes: sizesOf(options, sizeSet).filter((size) => input.sizes.includes(size)),
  price: input.price,
  compareAtPrice: input.compareAtPrice,
  ...(input.seoTitle !== undefined && { seoTitle: input.seoTitle || null }),
  ...(input.seoDescription !== undefined && {
    seoDescription: input.seoDescription || null,
  }),
  // Left out: as it is.
  details: input.details,
  care: input.care,
  ...(input.modelInfo !== undefined && {
    modelSize: input.modelInfo?.sizeWorn ?? null,
    modelHeightCm: input.modelInfo?.heightCm ?? null,
  }),
  lowStockThreshold: input.lowStockThreshold,
});

/** An address is taken when a product has it, or had it (it redirects there). */
export async function assertSlugFree(tx: Tx, slug: string, selfId?: string) {
  const taken = await tx.product.findFirst({
    where: {
      // What is in the bin gave its address back.
      deletedAt: null,
      OR: [{ slug }, { formerSlugs: { has: slug } }],
      ...(selfId && { id: { not: selfId } }),
    },
    select: { id: true },
  });
  if (taken) throw slugTaken();
}

/** Only an address that was public is worth a redirect; going back to an old one frees it. */
function formerSlugs(before: CatalogProduct, slug: string): string[] {
  const kept = before.formerSlugs.filter((former) => former !== slug);
  return before.slug !== slug && before.everPublished
    ? [...kept, before.slug]
    : kept;
}

/** "oxford-shirt-copy", then "-copy-2", "-copy-3"… */
const freeCopySlug = (tx: Tx, slug: string) => freeSlug(tx, `${slug}-copy`);

/** This address, or the first free one with a number behind it. */
export async function freeSlug(tx: Tx, slug: string): Promise<string> {
  for (let n = 1; ; n += 1) {
    const suffix = n === 1 ? '' : `-${n}`;
    const start = slug.slice(0, MAX_SLUG - suffix.length).replace(/-+$/, '');
    const candidate = `${start}${suffix}`;
    const used = await tx.product.count({
      where: {
        deletedAt: null,
        OR: [{ slug: candidate }, { formerSlugs: { has: candidate } }],
      },
    });
    if (used === 0) return candidate;
  }
}

/** A row per colour and size: new ones start at 0 (nothing sells before it is counted). */
export async function syncSkus(
  tx: Tx,
  productId: string,
  by: string,
): Promise<void> {
  const { colours, sizes } = await tx.product.findUniqueOrThrow({
    where: { id: productId },
    select: { colours: true, sizes: true },
  });
  const gone = {
    productId,
    OR: [{ colour: { notIn: colours } }, { size: { notIn: sizes } }],
  };
  const left = await tx.productSku.findMany({ where: gone });
  await moveStock(
    tx,
    left.map(({ qty, ...sku }) => ({ ...sku, change: -qty })),
    {
      reason: 'correction',
      by,
      note: 'The product no longer comes in it.',
      quiet: true,
    },
  );
  await tx.productSku.deleteMany({ where: gone });
  await tx.productSku.createMany({
    data: colours.flatMap((colour) =>
      sizes.map((size) => ({ productId, colour, size })),
    ),
    skipDuplicates: true,
  });
}

/** Barcodes that came along; a colour or size without one keeps what it had. */
async function saveBarcodes(
  tx: Tx,
  productId: string,
  lines: { colour: string; size: string; barcode?: string }[],
): Promise<void> {
  for (const { colour, size, barcode } of lines)
    if (barcode !== undefined)
      await tx.productSku.updateMany({
        where: { productId, colour, size },
        data: { barcode },
      });
}

/** What a bulk action changes on one product, or null when it is that way already or can't be. */
function bulkChange(
  product: CatalogProduct,
  body: ProductBulk,
  now: Date,
  sizesIn: (
    path: string,
    ageGroup: string | null,
  ) => { sizeSet: string; sizes: string[] } | null,
) {
  switch (body.action) {
    case 'publish': {
      return product.status === 'active' || !isPictured(product)
        ? null
        : goLive(product, now);
    }
    case 'archive':
      return product.status === 'archived'
        ? null
        : { status: 'archived' as const, everPublished: true, publishAt: null };
    case 'setCategory': {
      if (product.categoryPath === body.categoryId) return null;
      const stays =
        audienceOf(product.categoryPath) === audienceOf(body.categoryId);
      const ageGroupPath = stays ? product.ageGroupPath : null;
      const next = sizesIn(body.categoryId, ageGroupPath);
      return {
        categoryPath: body.categoryId,
        ageGroupPath,
        // Men's tops → women's tops: other sizes, so it starts with all of them.
        ...(next && next.sizeSet !== product.sizeSet && next),
      };
    }
  }
}
