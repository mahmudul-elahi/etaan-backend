import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service.js';
import { isUniqueViolation } from '../../core/database/unique-violation.js';
import { StoreError } from '../../core/store-api/store-error.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { Catalog, CatalogProduct, CatalogSku } from './catalog.types.js';
import { AUDIENCES, audienceOf, skuId, stockLines } from './product-facts.js';
import { readOptions } from './shop-options.js';

type Tx = Prisma.TransactionClient;

/** "New in" and "Best sellers" are this many products per audience. */
const COLLECTION_SIZE = 16;

/** The rows that make a CatalogProduct. */
export const productRows = {
  skus: true,
  photos: { orderBy: { position: 'asc' } },
} satisfies Prisma.ProductInclude;

/**
 * The catalogue, kept in memory. Listings, facets, search and the menu all look at every product,
 * so each server keeps a copy and asks the database only whether it is still the current one.
 * Holds a few thousand products comfortably; past that, move listings into SQL.
 */
@Injectable()
export class CatalogStore {
  private current: Catalog | undefined;
  private loading: Promise<Catalog> | undefined;

  constructor(private readonly prisma: PrismaService) {}

  async read(): Promise<Catalog> {
    const state = await this.prisma.catalogState.findUniqueOrThrow({
      where: { id: 1 },
    });
    if (this.current && this.current.revision >= state.revision)
      return this.current;
    // A load that began before this request may have missed the change it is after.
    const loaded = await (this.loading ??= this.load());
    return loaded.revision >= state.revision
      ? loaded
      : (this.loading ??= this.load());
  }

  /**
   * Changes the catalogue. Writes take turns (the first statement locks the state row until the
   * transaction ends), so what `change` reads through `tx` stays true until it is done, and
   * every server reads the catalogue again afterwards.
   */
  write<T>(change: (tx: Tx) => Promise<T>): Promise<T> {
    return this.transaction(async (tx) => {
      await this.markChanged(tx);
      return change(tx);
    });
  }

  /**
   * Takes its turn with every catalogue write and every other call of this, and gets the catalogue
   * as it is then: how checkouts hold and buy stock without two of them getting the same piece.
   * Call `markChanged(tx)` when `work` changes stock. Read through `tx` only: waiting for a second
   * connection while others wait for this lock can use them all up.
   */
  exclusive<T>(work: (tx: Tx, catalog: Catalog) => Promise<T>): Promise<T> {
    return this.transaction(async (tx) => {
      const [state] = await tx.$queryRaw<{ revision: number }[]>`
        SELECT "revision" FROM "CatalogState" WHERE "id" = 1 FOR UPDATE`;
      const catalog =
        this.current && this.current.revision === state?.revision
          ? this.current
          : await readCatalog(tx);
      this.keep(catalog);
      return work(tx, catalog);
    });
  }

  /** Every server reads the catalogue again once this transaction is committed. */
  async markChanged(tx: Tx): Promise<void> {
    await tx.catalogState.update({
      where: { id: 1 },
      data: { revision: { increment: 1 } },
    });
  }

  private async transaction<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.$transaction(work, {
        maxWait: 5_000,
        timeout: 20_000,
      });
    } catch (error) {
      // Callers check first; this is what is left when someone writes around this class.
      if (isUniqueViolation(error))
        throw new StoreError(409, 'CONFLICT', 'This already exists.');
      throw error;
    }
  }

  private async load(): Promise<Catalog> {
    try {
      const catalog = await this.prisma.$transaction(readCatalog, {
        // All of it as of one moment.
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        timeout: 20_000,
      });
      this.keep(catalog);
      return catalog;
    } finally {
      this.loading = undefined;
    }
  }

  private keep(catalog: Catalog): void {
    if (!this.current || catalog.revision >= this.current.revision)
      this.current = catalog;
  }
}

async function readCatalog(tx: Tx): Promise<Catalog> {
  const { revision } = await tx.catalogState.findUniqueOrThrow({
    where: { id: 1 },
  });
  const categories = await tx.category.findMany({
    orderBy: [{ position: 'asc' }, { path: 'asc' }],
  });
  // What is in the bin is nowhere.
  const all = await tx.product.findMany({
    where: { deletedAt: null },
    include: productRows,
    orderBy: { seq: 'asc' },
  });
  const sales = await tx.flashSale.findMany({
    where: { endsAt: { gt: new Date() }, deletedAt: null },
    include: { items: true },
    orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
  });
  const active = all.filter((product) => product.status === 'active');
  return {
    revision,
    categories,
    categoryByPath: new Map(categories.map((c) => [c.path, c])),
    all,
    active,
    activeBySlug: new Map(active.map((p) => [p.slug, p])),
    skus: new Map(all.flatMap(skusOf).map((sku) => [sku.id, sku])),
    newIds: firstPerAudience(
      active,
      (product) => -product.publishedAt.getTime(),
    ),
    bestSellerIds: firstPerAudience(active, (product) => product.salesRank),
    options: await readOptions(tx),
    collections: await tx.collection.findMany({
      where: { deletedAt: null },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    }),
    sales,
  };
}

const skusOf = (product: CatalogProduct): CatalogSku[] =>
  stockLines(product).map((line) => ({
    id: skuId(product.id, line.colour, line.size),
    product,
    ...line,
  }));

/** The products with the lowest score of each audience. */
function firstPerAudience(
  products: CatalogProduct[],
  score: (product: CatalogProduct) => number,
): Set<string> {
  return new Set(
    AUDIENCES.flatMap((audience) =>
      products
        .filter((product) => audienceOf(product.categoryPath) === audience)
        .sort((a, b) => score(a) - score(b))
        .slice(0, COLLECTION_SIZE)
        .map((product) => product.id),
    ),
  );
}
