import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  badChoice,
  notFound,
  StoreError,
} from '../../core/store-api/store-error.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { CatalogStore, productRows } from '../catalog/catalog.store.js';
import type { CatalogProduct } from '../catalog/catalog.types.js';
import { audienceOf, stockLines } from '../catalog/product-facts.js';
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
import { StorefrontCacheService } from '../storefront-cache/storefront-cache.service.js';
import {
  productTags,
  stockTags,
} from '../storefront-cache/storefront-cache.js';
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
  StockUpdate,
} from './product.schemas.js';

type Tx = Prisma.TransactionClient;

const productNotFound = () => notFound('This product does not exist.');
const slugTaken = () =>
  new StoreError(
    409,
    'SLUG_TAKEN',
    'Another product already uses this web address.',
  );

const newProductId = () => `prd_${randomBytes(6).toString('hex')}`;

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
  'seoTitle',
  'seoDescription',
] as const;

const auditView = (product: CatalogProduct) => ({
  ...product,
  category: product.categoryPath,
  ageGroup: product.ageGroupPath,
  // Which photo, on which colour: enough to see that they changed.
  photos: product.photos.map((photo) => `${photo.colour}:${photo.mediaId}`),
});

const asEntity = (product: Pick<CatalogProduct, 'id' | 'name'>) => ({
  type: 'product',
  id: product.id,
  label: product.name,
});

/** Every change staff make to products. Each one is in the audit log, or didn't happen. */
@Injectable()
export class ProductEditorService {
  constructor(
    private readonly store: CatalogStore,
    private readonly audit: AuditService,
    private readonly storefront: StorefrontCacheService,
  ) {}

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
      const { id } = await tx.product.create({
        data: {
          ...columns(input, sizeSet, options),
          id: newProductId(),
          everPublished: input.status !== 'draft',
          photos: { createMany: { data: photos } },
        },
      });
      await syncSkus(tx, id);
      await recordPhotoUse(tx, id, photos);
      const created = await load(tx, id);
      await this.audit.write(tx, actor, {
        action: 'created',
        entity: asEntity(created),
      });
      return created;
    });
    await this.storefront.refresh(productTags(product));
    return toAdminDetail(product);
  }

  async update(id: string, { version, ...input }: ProductUpdate, actor: Actor) {
    const { before, after } = await this.store.write(async (tx) => {
      const before = await load(tx, id);
      const options = await readOptions(tx);
      const sizeSet = checkChoices(
        input,
        await tx.category.findMany(),
        options,
      );
      if (before.version !== version)
        throw new StoreError(
          409,
          'VERSION_CONFLICT',
          'This product was changed by someone else.',
        );
      await assertSlugFree(tx, input.slug, id);
      const photos = await resolvePhotos(tx, input.photos, before.photos);
      const now = new Date();
      const firstTimeLive = input.status === 'active' && !before.everPublished;
      await tx.product.update({
        where: { id },
        data: {
          ...columns(input, sizeSet, options),
          version: { increment: 1 },
          updatedAt: now,
          ...(firstTimeLive && { publishedAt: now }),
          everPublished: before.everPublished || input.status !== 'draft',
          formerSlugs: formerSlugs(before, input.slug),
          photos: { deleteMany: {}, createMany: { data: photos } },
        },
      });
      await syncSkus(tx, id);
      await recordPhotoUse(tx, id, photos);
      const after = await load(tx, id);
      await this.audit.write(tx, actor, {
        action: before.status === after.status ? 'updated' : 'changedStatus',
        entity: asEntity(after),
        changes: changedFields(AUDITED, auditView(before), auditView(after)),
      });
      return { before, after };
    });
    await this.storefront.refresh(productTags(after, before.slug));
    return toAdminDetail(after);
  }

  async remove(id: string, actor: Actor): Promise<void> {
    const product = await this.store.write(async (tx) => {
      const product = await load(tx, id);
      if (!isDeletable(product))
        throw new StoreError(
          409,
          'NOT_DELETABLE',
          'Only drafts that were never published can be deleted.',
        );
      await tx.product.delete({ where: { id } });
      await recordPhotoUse(tx, id, []);
      await this.audit.write(tx, actor, {
        action: 'deleted',
        entity: asEntity(product),
      });
      return product;
    });
    await this.storefront.refresh(productTags(product));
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
      await syncSkus(tx, copyId);
      await recordPhotoUse(tx, copyId, photos);
      const created = await load(tx, copyId);
      await this.audit.write(tx, actor, {
        action: 'created',
        entity: asEntity(created),
      });
      return created;
    });
    await this.storefront.refresh(productTags(copy));
    return toAdminDetail(copy);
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
        where: { id: { in: body.ids } },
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
        if ('sizes' in data) await syncSkus(tx, before.id);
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
    await this.storefront.refresh(
      changed.flatMap((product) => productTags(product)),
    );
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
      for (const { colour, size, from, to } of changes) {
        // Checked again as it is written, for whatever changes stock without this class (orders).
        const { count } = await tx.productSku.updateMany({
          where: { productId: id, colour, size, qty: from },
          data: { qty: to },
        });
        if (count === 0) throw stockChanged();
      }
      await this.audit.write(tx, actor, {
        action: 'changedStock',
        entity: asEntity(before),
        changes: changes.map(({ colour, size, from, to }) => ({
          field: `stock ${colour} / ${size}`,
          before: String(from),
          after: String(to),
        })),
      });
      return load(tx, id);
    });
    await this.storefront.refresh(stockTags(id));
    return { stock: stockLines(product) };
  }
}

const stockChanged = () =>
  new StoreError(
    409,
    'STOCK_CHANGED',
    'Stock changed since the editor loaded it. Reload and try again.',
  );

async function load(tx: Tx, id: string): Promise<CatalogProduct> {
  const product = await tx.product.findUnique({
    where: { id },
    include: productRows,
  });
  if (!product) throw productNotFound();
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
  status: input.status,
  colours: input.colours,
  sizeSet,
  sizes: sizesOf(options, sizeSet).filter((size) => input.sizes.includes(size)),
  price: input.price,
  compareAtPrice: input.compareAtPrice,
  seoTitle: input.seoTitle || null,
  seoDescription: input.seoDescription || null,
  lowStockThreshold: input.lowStockThreshold,
});

/** An address is taken when a product has it, or had it (it redirects there). */
async function assertSlugFree(tx: Tx, slug: string, selfId?: string) {
  const taken = await tx.product.findFirst({
    where: {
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
async function freeCopySlug(tx: Tx, slug: string): Promise<string> {
  for (let n = 1; ; n += 1) {
    const suffix = n === 1 ? '-copy' : `-copy-${n}`;
    const candidate = `${slug.slice(0, MAX_SLUG - suffix.length)}${suffix}`;
    const used = await tx.product.count({
      where: {
        OR: [{ slug: candidate }, { formerSlugs: { has: candidate } }],
      },
    });
    if (used === 0) return candidate;
  }
}

/** A row per colour and size: new ones start at 0 (nothing sells before it is counted). */
async function syncSkus(tx: Tx, productId: string): Promise<void> {
  const { colours, sizes } = await tx.product.findUniqueOrThrow({
    where: { id: productId },
    select: { colours: true, sizes: true },
  });
  await tx.productSku.deleteMany({
    where: {
      productId,
      OR: [{ colour: { notIn: colours } }, { size: { notIn: sizes } }],
    },
  });
  await tx.productSku.createMany({
    data: colours.flatMap((colour) =>
      sizes.map((size) => ({ productId, colour, size })),
    ),
    skipDuplicates: true,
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
      const pictured = product.colours.every((colour) =>
        product.photos.some((photo) => photo.colour === colour),
      );
      if (product.status === 'active' || !pictured) return null;
      return {
        status: 'active' as const,
        everPublished: true,
        ...(!product.everPublished && { publishedAt: now }),
      };
    }
    case 'archive':
      return product.status === 'archived'
        ? null
        : { status: 'archived' as const, everPublished: true };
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
