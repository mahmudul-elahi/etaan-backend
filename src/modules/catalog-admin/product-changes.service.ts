import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { oneAtATime } from '../../core/database/one-at-a-time.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { newId } from '../../core/store-api/new-id.js';
import {
  badChoice,
  conflict,
  notFound,
} from '../../core/store-api/store-error.js';
import { DAY } from '../../core/time/dhaka-day.js';
import type {
  Collection,
  Prisma,
  Product,
  ProductChange,
} from '../../generated/prisma/client.js';
import { CatalogStore } from '../catalog/catalog.store.js';
import { money } from '../catalog/product-facts.js';
import {
  AuditService,
  changedFields,
  type Actor,
  type AuditRecord,
} from '../staff/audit.service.js';
import { MAX_IN_COLLECTION } from './collection.schemas.js';
import { isPriceChange, pricesAfter, type Prices } from './price-changes.js';
import { asEntity } from './product-editor.service.js';
import type { BulkChange, ChangePreview, Changes } from './product.schemas.js';

type Tx = Prisma.TransactionClient;
type Fields = Partial<
  Pick<Product, 'price' | 'compareAtPrice' | 'season' | 'lowStockThreshold'>
>;

/** What a change does to one product. */
type Step = { product: Product } & (
  | { fields: Fields }
  /** It goes into the collection: nothing of the product itself changes. */
  | { fields: null }
);
export interface Skipped {
  id: string;
  name: string;
  code: string;
}
interface Plan {
  steps: Step[];
  skipped: Skipped[];
  target: { name: string; collection?: Collection } | null;
  check: string;
}
/** Kept with a change, to take it back: the version it left behind, and what was there before. */
interface Kept {
  id: string;
  version: number;
  before: Fields;
}

const BACK_FOR = DAY;
const SHOWN = 50;

const toPrices = ({ price, compareAtPrice }: Prices) => ({
  price: money(price),
  compareAtPrice: compareAtPrice === null ? null : money(compareAtPrice),
});

/** One change for up to 100 products: looked at first, saved after that, and taken back for a day. */
@Injectable()
export class ProductChangesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly store: CatalogStore,
    private readonly audit: AuditService,
  ) {}

  /** Saves nothing. */
  async preview({ ids, change }: ChangePreview) {
    const { steps, skipped, check } = await plan(this.prisma, ids, change);
    return {
      check,
      items: steps.map(({ product, fields }) => ({
        id: product.id,
        name: product.name,
        was: isPriceChange(change) ? toPrices(product) : null,
        now: isPriceChange(change) ? toPrices({ ...product, ...fields }) : null,
      })),
      skipped,
    };
  }

  /** Only what staff saw: if a product or a price is another by now, nothing is saved. */
  apply({ ids, change, reason, check }: Changes, actor: Actor) {
    return this.inTurn(async (tx) => {
      const planned = await plan(tx, ids, change);
      if (planned.check !== check)
        throw conflict('CHANGED', 'Something changed since the preview.');
      const { steps, skipped, target } = planned;
      const now = new Date();
      const kept: Kept[] = [];
      const records: AuditRecord[] = [];
      for (const { product, fields } of steps) {
        const { id, version } = product;
        if (fields)
          await tx.product.update({
            where: { id },
            data: { ...fields, version: { increment: 1 }, updatedAt: now },
          });
        kept.push({
          id,
          version: fields ? version + 1 : version,
          before: fields ? valuesOf(product, fields) : {},
        });
        records.push(
          recordOf(product, fields, reason, {
            before: null,
            after: target?.name ?? null,
          }),
        );
      }
      if (target?.collection)
        await setProducts(tx, target.collection, [
          ...target.collection.productIds,
          ...kept.map(({ id }) => id),
        ]);
      const { id } = await tx.productChange.create({
        data: {
          id: newId('chg'),
          at: now,
          by: actor.staff.name,
          reason,
          change,
          target: target?.name,
          items: kept as unknown as Prisma.JsonArray,
        },
      });
      await this.audit.write(tx, actor, ...records);
      return {
        id,
        updated: steps.map(({ product }) => named(product)),
        skipped,
      };
    });
  }

  async list() {
    const changes = await this.prisma.productChange.findMany({
      orderBy: [{ at: 'desc' }, { id: 'desc' }],
      take: SHOWN,
    });
    return {
      items: changes.map((done) => ({
        id: done.id,
        at: done.at.toISOString(),
        by: done.by,
        reason: done.reason,
        change: done.change,
        target: done.target,
        products: keptIn(done).length,
        canGoBack: canGoBack(done),
      })),
    };
  }

  /** Once, within a day. A product somebody changed since then keeps that change. */
  back(id: string, actor: Actor) {
    return this.inTurn(async (tx) => {
      const done = await tx.productChange.findUnique({ where: { id } });
      if (!done) throw notFound('This change does not exist.');
      if (!canGoBack(done))
        throw conflict('TOO_LATE', 'This cannot be taken back any more.');
      const now = new Date();
      const change = done.change as BulkChange;
      const collection =
        change.kind === 'collection'
          ? await tx.collection.findUnique({
              where: { id: change.collectionId },
            })
          : null;
      const kept = keptIn(done);
      const products = await tx.product.findMany({
        where: { id: { in: kept.map((item) => item.id) } },
      });
      const updated: Product[] = [];
      const skipped: Skipped[] = [];
      const records: AuditRecord[] = [];
      const reason = `Taken back: ${done.reason}`;
      for (const { id: productId, version, before } of kept) {
        const product = products.find((entry) => entry.id === productId);
        const isAsLeft =
          change.kind === 'collection'
            ? collection?.productIds.includes(productId)
            : product?.version === version;
        if (!product || product.deletedAt || !isAsLeft) {
          skipped.push({
            id: productId,
            name: product?.name ?? '',
            code: product ? 'CHANGED_SINCE' : 'NOT_FOUND',
          });
          continue;
        }
        const fields = change.kind === 'collection' ? null : before;
        if (fields)
          await tx.product.update({
            where: { id: productId },
            data: { ...fields, version: { increment: 1 }, updatedAt: now },
          });
        updated.push(product);
        records.push(
          recordOf(product, fields, reason, {
            before: done.target,
            after: null,
          }),
        );
      }
      if (collection)
        await setProducts(
          tx,
          collection,
          collection.productIds.filter(
            (productId) => !updated.some((product) => product.id === productId),
          ),
        );
      await tx.productChange.update({ where: { id }, data: { backAt: now } });
      await this.audit.write(tx, actor, ...records);
      return { id, updated: updated.map(named), skipped };
    });
  }

  private inTurn<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.store.write(async (tx) => {
      await oneAtATime(tx, 'collections');
      return work(tx);
    });
  }
}

const named = ({ id, slug }: Product) => ({ id, slug });
const keptIn = ({ items }: ProductChange) => items as unknown as Kept[];
const canGoBack = (done: ProductChange) =>
  done.backAt === null &&
  keptIn(done).length > 0 &&
  Date.now() - done.at.getTime() < BACK_FOR;

const setProducts = (tx: Tx, { id }: Collection, productIds: string[]) =>
  tx.collection.update({
    where: { id },
    data: { productIds, version: { increment: 1 }, updatedAt: new Date() },
  });

const FIELDS = [
  'price',
  'compareAtPrice',
  'season',
  'lowStockThreshold',
] as const satisfies (keyof Fields)[];

/** The same fields as they are now. */
const valuesOf = (product: Product, fields: Fields): Fields =>
  Object.fromEntries(
    FIELDS.filter((field) => field in fields).map((field) => [
      field,
      product[field],
    ]),
  );

/** One entry for each product, with the reason. */
const recordOf = (
  product: Product,
  fields: Fields | null,
  reason: string,
  collection: { before: string | null; after: string | null },
): AuditRecord => ({
  action: 'updated',
  entity: asEntity(product),
  changes: [
    ...(fields
      ? changedFields(FIELDS, product, { ...product, ...fields })
      : [{ field: 'collection', ...collection }]),
    { field: 'reason', before: null, after: reason },
  ],
});

async function plan(db: Tx, ids: string[], change: BulkChange): Promise<Plan> {
  const products = await db.product.findMany({
    where: { id: { in: ids }, deletedAt: null },
  });
  const target = await targetOf(db, change);
  const collected = target?.collection?.productIds ?? [];
  let room = MAX_IN_COLLECTION - collected.length;
  const steps: Step[] = [];
  const skipped: Skipped[] = [];
  for (const id of ids) {
    const product = products.find((entry) => entry.id === id);
    if (!product) {
      skipped.push({ id, name: '', code: 'NOT_FOUND' });
      continue;
    }
    let result: Fields | null | string;
    if (change.kind === 'collection') {
      if (collected.includes(id)) result = 'ALREADY';
      else result = room > 0 ? null : 'COLLECTION_FULL';
      if (result === null) room -= 1;
    } else result = fieldsAfter(product, change);
    if (typeof result === 'string')
      skipped.push({ id, name: product.name, code: result });
    else steps.push({ product, fields: result });
  }
  // Everything staff were shown, in short.
  const check = createHash('sha256')
    .update(
      JSON.stringify([
        change,
        target?.name,
        target?.collection?.version,
        steps.map(({ product, fields }) => [
          product.id,
          product.version,
          fields,
        ]),
        skipped,
      ]),
    )
    .digest('base64url');
  return { steps, skipped, target, check };
}

function fieldsAfter(
  product: Product,
  change: Exclude<BulkChange, { kind: 'collection' }>,
): Fields | string {
  if (isPriceChange(change)) return pricesAfter(product, change);
  if (change.kind === 'season')
    return product.season === change.season
      ? 'ALREADY'
      : { season: change.season };
  return product.lowStockThreshold === change.value
    ? 'ALREADY'
    : { lowStockThreshold: change.value };
}

/** The season or the collection they go to, by the name it has now. */
async function targetOf(db: Tx, change: BulkChange): Promise<Plan['target']> {
  if (change.kind === 'season') {
    const season = await db.season.findUnique({
      where: { code: change.season },
    });
    if (!season || season.hidden) throw badChoice('change');
    return { name: season.name };
  }
  if (change.kind !== 'collection') return null;
  const collection = await db.collection.findUnique({
    where: { id: change.collectionId },
  });
  if (!collection || collection.deletedAt) throw badChoice('change');
  return { name: collection.name, collection };
}
