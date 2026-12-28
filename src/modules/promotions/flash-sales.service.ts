import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service.js';
import { pageOfAll, sortRows } from '../../core/store-api/list-query.js';
import { newId } from '../../core/store-api/new-id.js';
import {
  badChoice,
  conflict,
  notFound,
  versionConflict,
} from '../../core/store-api/store-error.js';
import { DAY } from '../../core/time/dhaka-day.js';
import type {
  FlashSale,
  FlashSaleItem,
  Prisma,
  Product,
} from '../../generated/prisma/client.js';
import { CatalogStore } from '../catalog/catalog.store.js';
import { inShopOrder, isChoice, pathsOf } from '../catalog/category-tree.js';
import { money } from '../catalog/product-facts.js';
import {
  bannerColumn,
  mediaIdsOf,
  picturesOf,
  saleBannerSchema,
  shownBanner,
  usePictures,
} from '../content/pictures.js';
import { freeCopyName, ItemKinds } from '../items/item-kinds.js';
import { recordMediaUse } from '../media/media-use.js';
import {
  AuditService,
  changedFields,
  type Actor,
} from '../staff/audit.service.js';
import type {
  FlashCreate,
  FlashList,
  FlashUpdate,
} from './promotion.schemas.js';

type Tx = Prisma.TransactionClient;

/** As many as a sale can have. */
const MAX_ITEMS = 200;

type FlashItem = FlashSaleItem & {
  product: Pick<Product, 'name' | 'price' | 'deletedAt'>;
};
type FullSale = FlashSale & { items: FlashItem[] };

const rows = {
  items: {
    include: {
      product: { select: { name: true, price: true, deletedAt: true } },
    },
    orderBy: { product: { seq: 'asc' } },
  },
} satisfies Prisma.FlashSaleInclude;

const statusOf = (
  { startsAt, endsAt }: Pick<FlashSale, 'startsAt' | 'endsAt'>,
  now: Date,
) => {
  if (endsAt <= now) return 'ended' as const;
  return startsAt > now ? ('scheduled' as const) : ('active' as const);
};

const bannerOf = ({ banner }: Pick<FlashSale, 'banner'>) =>
  shownBanner(saleBannerSchema, banner);

const toRow = (sale: FlashSale, now: Date) => ({
  id: sale.id,
  version: sale.version,
  title: sale.title,
  startsAt: sale.startsAt.toISOString(),
  endsAt: sale.endsAt.toISOString(),
  status: statusOf(sale, now),
  perCustomerLimit: sale.perCustomerLimit,
  banner: bannerOf(sale),
});

const toDetail = (sale: FullSale) => ({
  ...toRow(sale, new Date()),
  items: sale.items
    .filter(({ product }) => product.deletedAt === null)
    .map(({ productId, price, product }) => ({
      productId,
      name: product.name,
      price: money(product.price),
      salePrice: price,
    })),
});

const asEntity = ({ id, title }: FlashSale) => ({
  type: 'flashSale',
  id,
  label: title,
});

const auditView = (sale: FullSale) => ({
  title: sale.title,
  startsAt: sale.startsAt.toISOString(),
  endsAt: sale.endsAt.toISOString(),
  perCustomerLimit: sale.perCustomerLimit,
  items: sale.items.map(
    ({ product, price }) => `${product.name}: ${price / 100}`,
  ),
  banner: picturesOf(bannerOf(sale)).map(({ src }) => src),
});
const AUDITED = [
  'title',
  'startsAt',
  'endsAt',
  'perCustomerLimit',
  'items',
  'banner',
] as const;

/** Flash sales as staff plan them. The shop follows its own clock: see `priceAt`. */
@Injectable()
export class FlashSalesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogStore,
    private readonly audit: AuditService,
    kinds: ItemKinds,
  ) {
    kinds.register<FlashSale>({
      kind: 'flash-sales',
      area: 'promotions',
      entityType: 'flashSale',
      inCatalogue: true,
      table: (tx) => tx.flashSale,
      nameOf: ({ title }) => title,
      // A sale can't be off, so its copy is planned a year later: staff give it its real dates.
      copy: async (tx, { id: sourceId, version: _version, ...source }) => {
        const items = await tx.flashSaleItem.findMany({
          where: { flashSaleId: sourceId },
        });
        const year = 365 * DAY;
        const now = Date.now();
        const moved =
          Math.ceil(Math.max(now + year - source.startsAt.getTime(), 0) / DAY) *
          DAY;
        const banner = bannerOf(source);
        const copy = await tx.flashSale.create({
          data: {
            ...source,
            banner: bannerColumn(banner),
            id: newId('fls'),
            title: await freeCopyName(source.title, 80, () =>
              Promise.resolve(false),
            ),
            startsAt: new Date(source.startsAt.getTime() + moved),
            endsAt: new Date(source.endsAt.getTime() + moved),
            items: {
              create: items.map(({ productId, price }) => ({
                productId,
                price,
              })),
            },
          },
        });
        await recordPictures(tx, copy.id, banner);
        return copy;
      },
      onPurge: (tx, { id }) => recordPictures(tx, id, null),
      assertDeletable: (_tx, sale) => {
        assertNotStarted(sale);
        return Promise.resolve();
      },
      assertRestorable: async (tx, sale) => {
        const items = await tx.flashSaleItem.findMany({
          where: { flashSaleId: sale.id },
        });
        await assertNoOverlap(
          tx,
          sale,
          items.map(({ productId }) => productId),
          sale.id,
        );
      },
    });
  }

  async list({ sort, ...page }: FlashList) {
    const now = new Date();
    const sales = await this.prisma.flashSale.findMany({
      where: { deletedAt: null },
      orderBy: [{ startsAt: 'desc' }, { id: 'desc' }],
    });
    const sorted = sort
      ? sortRows(sales, sort, {
          title: ({ title }) => title,
          starts: ({ startsAt }) => startsAt,
          ends: ({ endsAt }) => endsAt,
        })
      : sales;
    const { items, ...rest } = pageOfAll(sorted, page);
    return { items: items.map((sale) => toRow(sale, now)), ...rest };
  }

  async one(id: string) {
    return toDetail(await load(this.prisma, id));
  }

  /**
   * What a category and those below it have in the shop, to put in a sale at once. The sale keeps
   * the products: one that joins the category later isn't in it.
   */
  async categoryProducts(path: string) {
    const catalog = await this.catalog.read();
    const category = catalog.categoryByPath.get(path);
    if (!category || !isChoice(category)) throw badChoice('categoryId');
    const products = inShopOrder(
      category,
      catalog.active.filter((product) =>
        pathsOf(catalog, product).includes(path),
      ),
    );
    return {
      items: products.slice(0, MAX_ITEMS).map(({ id, name, price }) => ({
        productId: id,
        name,
        price: money(price),
      })),
      total: products.length,
    };
  }

  create({ items, banner, ...sale }: FlashCreate, actor: Actor) {
    return this.catalog.write(async (tx) => {
      await assertItems(tx, items);
      await assertNoOverlap(
        tx,
        sale,
        items.map(({ productId }) => productId),
      );
      await usePictures(tx, picturesOf(banner), 'banner');
      const created = await tx.flashSale.create({
        data: {
          id: newId('fls'),
          ...sale,
          banner: bannerColumn(banner),
          items: { create: toItems(items) },
        },
        include: rows,
      });
      await recordPictures(tx, created.id, banner);
      await this.audit.write(tx, actor, {
        action: 'created',
        entity: asEntity(created),
      });
      return toDetail(created);
    });
  }

  update(
    id: string,
    { items, version, banner, ...sale }: FlashUpdate,
    actor: Actor,
  ) {
    return this.catalog.write(async (tx) => {
      const before = await load(tx, id);
      if (before.version !== version) throw versionConflict('flash sale');
      if (statusOf(before, new Date()) === 'ended') throw ended();
      await assertItems(tx, items);
      await assertNoOverlap(
        tx,
        sale,
        items.map(({ productId }) => productId),
        id,
      );
      await usePictures(tx, picturesOf(banner), 'banner');
      await tx.flashSaleItem.deleteMany({ where: { flashSaleId: id } });
      const after = await tx.flashSale.update({
        where: { id },
        data: {
          ...sale,
          banner: bannerColumn(banner),
          version: { increment: 1 },
          items: { create: toItems(items) },
        },
        include: rows,
      });
      if (banner !== undefined) await recordPictures(tx, id, banner);
      await this.audit.write(tx, actor, {
        action: 'updated',
        entity: asEntity(after),
        changes: changedFields(AUDITED, auditView(before), auditView(after)),
      });
      return toDetail(after);
    });
  }

  /** Ends it now. One that hasn't started never will. */
  end(id: string, actor: Actor) {
    return this.catalog.write(async (tx) => {
      const now = new Date();
      const before = await load(tx, id);
      if (statusOf(before, now) === 'ended') throw ended();
      const after = await tx.flashSale.update({
        where: { id },
        data: {
          endsAt: now,
          ...(before.startsAt > now && { startsAt: now }),
          version: { increment: 1 },
        },
        include: rows,
      });
      await this.audit.write(tx, actor, {
        action: 'updated',
        entity: asEntity(after),
        changes: changedFields(AUDITED, auditView(before), auditView(after)),
      });
      return toDetail(after);
    });
  }

  remove(id: string, actor: Actor): Promise<void> {
    return this.catalog.write(async (tx) => {
      const sale = await load(tx, id);
      assertNotStarted(sale);
      await tx.flashSale.update({
        where: { id },
        data: { deletedAt: new Date(), deletedBy: actor.staff.name },
      });
      await this.audit.write(tx, actor, {
        action: 'deleted',
        entity: asEntity(sale),
      });
    });
  }
}

const ended = () => conflict('ENDED', 'This sale is over.');

/** So nobody deletes them from the photo library while the sale has them. */
const recordPictures = (
  tx: Tx,
  id: string,
  banner: Parameters<typeof picturesOf>[0],
) =>
  recordMediaUse(
    tx,
    { entityType: 'flashSale', entityId: id, field: 'banner' },
    mediaIdsOf(picturesOf(banner)),
  );

const toItems = (items: FlashCreate['items']) =>
  items.map(({ productId, salePrice }) => ({ productId, price: salePrice }));

async function load(db: Tx, id: string): Promise<FullSale> {
  const sale = await db.flashSale.findUnique({ where: { id }, include: rows });
  if (!sale || sale.deletedAt)
    throw notFound('This flash sale does not exist.');
  return sale;
}

function assertNotStarted({ startsAt }: FlashSale): void {
  if (startsAt <= new Date())
    throw conflict(
      'ALREADY_STARTED',
      'A sale that has started can only be ended.',
    );
}

/** Products the shop has, each below its usual price. */
async function assertItems(tx: Tx, items: FlashCreate['items']) {
  const products = await tx.product.findMany({
    where: {
      id: { in: items.map(({ productId }) => productId) },
      deletedAt: null,
    },
    select: { id: true, price: true },
  });
  const isCheaper = ({ productId, salePrice }: FlashCreate['items'][number]) =>
    products.some(({ id, price }) => id === productId && salePrice < price);
  if (!items.every(isCheaper)) throw badChoice('items');
}

/** A product has one price at a time, so it is in one sale at a time. */
async function assertNoOverlap(
  tx: Tx,
  { startsAt, endsAt }: Pick<FlashSale, 'startsAt' | 'endsAt'>,
  productIds: string[],
  selfId?: string,
): Promise<void> {
  const taken = await tx.flashSaleItem.findMany({
    where: {
      productId: { in: productIds },
      flashSale: {
        deletedAt: null,
        startsAt: { lt: endsAt },
        endsAt: { gt: startsAt },
        ...(selfId && { id: { not: selfId } }),
      },
    },
  });
  if (taken.length > 0)
    throw conflict('OVERLAP', 'In another flash sale at the same time.', {
      productIds: [...new Set(taken.map(({ productId }) => productId))],
    });
}
