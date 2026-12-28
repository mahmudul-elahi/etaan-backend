import { Injectable } from '@nestjs/common';
import { oneAtATime } from '../../core/database/one-at-a-time.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { holds, pageOfAll, sortRows } from '../../core/store-api/list-query.js';
import { newId } from '../../core/store-api/new-id.js';
import {
  badChoice,
  conflict,
  notFound,
  versionConflict,
} from '../../core/store-api/store-error.js';
import type { Collection, Prisma } from '../../generated/prisma/client.js';
import { CatalogStore } from '../catalog/catalog.store.js';
import type { Catalog } from '../catalog/catalog.types.js';
import { activeCollections } from '../catalog/listing.js';
import { readSetting } from '../content/admin-settings.service.js';
import { collectionsIn } from '../content/home-sections.js';
import { freeCopyName, inUse, ItemKinds } from '../items/item-kinds.js';
import {
  AuditService,
  changedFields,
  type Actor,
} from '../staff/audit.service.js';
import { sameName } from '../staff/roles.service.js';
import {
  MAX_COLLECTION_NAME,
  type CollectionCreate,
  type CollectionList,
  type CollectionUpdate,
} from './collection.schemas.js';
import { toPicked } from './product-tools.service.js';

type Tx = Prisma.TransactionClient;

const asEntity = ({ id, name }: Collection) => ({
  type: 'collection',
  id,
  label: name,
});
const nameTaken = () =>
  conflict('NAME_TAKEN', 'Another collection already has this name.');

const isTaken = async (tx: Tx, name: string, selfId?: string) =>
  (await tx.collection.count({
    where: {
      name: sameName(name),
      deletedAt: null,
      ...(selfId && { id: { not: selfId } }),
    },
  })) > 0;

/** Those the home page shows, hidden sections too. */
const onHomeNow = async (db: Tx) =>
  new Set(collectionsIn((await readSetting(db, 'home')).value));

/** Products of it that the shop still has, whatever their status. */
const productsOf = ({ all }: Catalog, { productIds }: Collection) =>
  productIds.flatMap((id) => all.find((product) => product.id === id) ?? []);

/** Products staff put together by hand, for a row on the home page or a link. */
@Injectable()
export class CollectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly store: CatalogStore,
    private readonly audit: AuditService,
    kinds: ItemKinds,
  ) {
    kinds.register<Collection>({
      kind: 'collections',
      area: 'categories',
      entityType: 'collection',
      inCatalogue: true,
      table: (tx) => tx.collection,
      nameOf: ({ name }) => name,
      activeAs: (active) => ({ active }),
      copy: async (tx, { name, productIds }) =>
        tx.collection.create({
          data: {
            id: newId('col'),
            name: await freeCopyName(name, MAX_COLLECTION_NAME, (copy) =>
              isTaken(tx, copy),
            ),
            productIds,
            active: false,
          },
        }),
      assertDeletable: (tx, { id }) => assertNotOnHome(tx, id),
      assertRestorable: async (tx, { name }) => {
        if (await isTaken(tx, name)) throw nameTaken();
      },
    });
  }

  async list({ q, sort, ...page }: CollectionList) {
    const [catalog, onHome] = await Promise.all([
      this.store.read(),
      onHomeNow(this.prisma),
    ]);
    const rows = catalog.collections
      .filter(({ name }) => holds(q, name))
      .map((collection) => toRow(catalog, collection, onHome));
    return pageOfAll(
      sort
        ? sortRows(rows, sort, {
            name: ({ name }) => name,
            products: ({ products }) => products,
            updated: ({ updatedAt }) => updatedAt,
          })
        : rows,
      page,
    );
  }

  async options() {
    return activeCollections(await this.store.read());
  }

  async one(id: string) {
    const [catalog, onHome] = await Promise.all([
      this.store.read(),
      onHomeNow(this.prisma),
    ]);
    const collection = catalog.collections.find((entry) => entry.id === id);
    if (!collection) throw notFound('This collection does not exist.');
    return {
      ...toRow(catalog, collection, onHome),
      version: collection.version,
      products: productsOf(catalog, collection).map(toPicked),
    };
  }

  async create(input: CollectionCreate, actor: Actor) {
    const { id } = await this.inTurn(async (tx) => {
      if (await isTaken(tx, input.name)) throw nameTaken();
      await assertProducts(tx, input.productIds);
      const created = await tx.collection.create({
        data: { id: newId('col'), ...input },
      });
      await this.audit.write(tx, actor, {
        action: 'created',
        entity: asEntity(created),
      });
      return created;
    });
    return this.one(id);
  }

  async update(
    id: string,
    { version, ...input }: CollectionUpdate,
    actor: Actor,
  ) {
    await this.inTurn(async (tx) => {
      const before = await load(tx, id);
      if (before.version !== version) throw versionConflict('collection');
      if (await isTaken(tx, input.name, id)) throw nameTaken();
      await assertProducts(tx, input.productIds);
      const after = await tx.collection.update({
        where: { id },
        data: { ...input, version: version + 1, updatedAt: new Date() },
      });
      const products = await tx.product.findMany({
        where: { id: { in: [...before.productIds, ...after.productIds] } },
        select: { id: true, name: true },
      });
      const names = new Map(products.map((each) => [each.id, each.name]));
      const shown = ({ name, active, productIds }: Collection) => ({
        name,
        active,
        products: productIds.map((each) => names.get(each) ?? each),
      });
      await this.audit.write(tx, actor, {
        action: 'updated',
        entity: asEntity(after),
        changes: changedFields(
          ['name', 'active', 'products'],
          shown(before),
          shown(after),
        ),
      });
    });
    return this.one(id);
  }

  remove(id: string, actor: Actor): Promise<void> {
    return this.inTurn(async (tx) => {
      const collection = await load(tx, id);
      await assertNotOnHome(tx, id);
      await tx.collection.update({
        where: { id },
        data: { deletedAt: new Date(), deletedBy: actor.staff.name },
      });
      await this.audit.write(tx, actor, {
        action: 'deleted',
        entity: asEntity(collection),
      });
    });
  }

  private inTurn<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.store.write(async (tx) => {
      await oneAtATime(tx, 'collections');
      return work(tx);
    });
  }
}

const toRow = (
  catalog: Catalog,
  collection: Collection,
  onHome: Set<string>,
) => ({
  id: collection.id,
  name: collection.name,
  active: collection.active,
  onHome: onHome.has(collection.id),
  updatedAt: collection.updatedAt.toISOString(),
  products: productsOf(catalog, collection).length,
});

async function load(tx: Tx, id: string): Promise<Collection> {
  const collection = await tx.collection.findUnique({ where: { id } });
  if (!collection || collection.deletedAt)
    throw notFound('This collection does not exist.');
  return collection;
}

async function assertProducts(tx: Tx, ids: string[]): Promise<void> {
  const found = await tx.product.count({
    where: { id: { in: ids }, deletedAt: null },
  });
  if (found !== ids.length) throw badChoice('productIds');
}

async function assertNotOnHome(tx: Tx, id: string): Promise<void> {
  if ((await onHomeNow(tx)).has(id))
    throw inUse([{ kind: 'content', id: 'home', label: 'Home page' }]);
}
