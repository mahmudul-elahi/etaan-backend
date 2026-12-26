import { Injectable } from '@nestjs/common';
import { nextNumber } from '../../core/database/one-at-a-time.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { listOf, rowsOf, sortOf } from '../../core/store-api/list-query.js';
import { newId } from '../../core/store-api/new-id.js';
import {
  badChoice,
  conflict,
  notFound,
  versionConflict,
} from '../../core/store-api/store-error.js';
import { dhakaDay } from '../../core/time/dhaka-day.js';
import type {
  Prisma,
  Purchase,
  PurchaseLine,
} from '../../generated/prisma/client.js';
import { CatalogStore } from '../catalog/catalog.store.js';
import type { Catalog } from '../catalog/catalog.types.js';
import { skuId } from '../catalog/product-facts.js';
import { findSku, keyOf } from '../catalog/sku.js';
import { ItemKinds } from '../items/item-kinds.js';
import {
  AuditService,
  changedFields,
  type Actor,
} from '../staff/audit.service.js';
import { averageCost } from './average-cost.js';
import { purchaseRows, toPurchaseRow } from './purchase-views.js';
import { moveStock } from './stock-moves.js';
import { optionsOf, thumbOf } from './stock.service.js';
import type {
  PurchaseCreate,
  PurchaseList,
  PurchaseUpdate,
} from './stock.schemas.js';

type Tx = Prisma.TransactionClient;
type NewLine = Omit<PurchaseLine, 'purchaseId'>;

const asEntity = ({ id, number }: Purchase) => ({
  type: 'purchase',
  id,
  label: `Purchase ${number}`,
});
const purchaseClosed = () =>
  conflict('PURCHASE_CLOSED', 'It was received or cancelled already.');

const freeNumber = async (tx: Tx) =>
  `PO-${String(await nextNumber(tx, 'purchase')).padStart(5, '0')}`;

const sumsOf = (
  extraCost: number,
  lines: Pick<PurchaseLine, 'qty' | 'cost'>[],
) => ({
  pieces: lines.reduce((sum, { qty }) => sum + qty, 0),
  total: lines.reduce((sum, { qty, cost }) => sum + qty * cost, extraCost),
});

/** What the shop buys. Receiving it fills the stock and sets what a piece costs. */
@Injectable()
export class PurchasesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogStore,
    private readonly audit: AuditService,
    kinds: ItemKinds,
  ) {
    kinds.register<Purchase>({
      kind: 'purchases',
      area: 'purchases',
      entityType: 'purchase',
      table: (tx) => tx.purchase,
      nameOf: ({ number }) => number,
      copy: async (tx, { id: from }) => {
        const { supplierId, extraCost, note, pieces, total, lines } =
          await tx.purchase.findUniqueOrThrow({
            where: { id: from },
            include: { lines: true },
          });
        return tx.purchase.create({
          data: {
            id: newId('pur'),
            number: await freeNumber(tx),
            day: dhakaDay(new Date()),
            supplierId,
            extraCost,
            note,
            pieces,
            total,
            lines: {
              create: lines.map(({ purchaseId: _from, ...line }) => line),
            },
          },
        });
      },
      assertDeletable: (_tx, { status }) =>
        status === 'draft'
          ? Promise.resolve()
          : Promise.reject(purchaseClosed()),
    });
  }

  async list({ q, supplier, status, sort, ...page }: PurchaseList) {
    const where: Prisma.PurchaseWhereInput = {
      deletedAt: null,
      supplierId: supplier,
      status,
      ...(q && {
        OR: [
          { number: { contains: q.toUpperCase() } },
          { supplier: { name: { contains: q, mode: 'insensitive' } } },
        ],
      }),
    };
    const { field, order } = sortOf(sort ?? '-date');
    const [purchases, total] = await Promise.all([
      this.prisma.purchase.findMany({
        where,
        include: purchaseRows,
        orderBy: [
          { [field === 'date' ? 'day' : field]: order },
          { createdAt: 'desc' },
        ],
        ...rowsOf(page),
      }),
      this.prisma.purchase.count({ where }),
    ]);
    return listOf(purchases.map(toPurchaseRow), total, page);
  }

  async one(id: string) {
    const [purchase, catalog] = await Promise.all([
      this.prisma.purchase.findFirst({
        where: { id, deletedAt: null },
        include: { ...purchaseRows, lines: { orderBy: { position: 'asc' } } },
      }),
      this.catalog.read(),
    ]);
    if (!purchase) throw purchaseNotFound();
    const { receivedAt, receivedBy } = purchase;
    return {
      ...toPurchaseRow(purchase),
      extraCost: purchase.extraCost,
      note: purchase.note,
      received: receivedAt && {
        at: receivedAt.toISOString(),
        by: receivedBy ?? '',
      },
      version: purchase.version,
      lines: purchase.lines.map((line) => ({
        skuId: skuId(line.productId, line.colour, line.size),
        name: line.name,
        options: line.options,
        image: thumbOf(catalog, line),
        qty: line.qty,
        cost: line.cost,
      })),
    };
  }

  async create(input: PurchaseCreate, actor: Actor) {
    const lines = this.linesOf(await this.catalog.read(), input.lines);
    const id = await this.prisma.$transaction(async (tx) => {
      await assertSupplier(tx, input.supplierId);
      const purchase = await tx.purchase.create({
        data: {
          id: newId('pur'),
          number: await freeNumber(tx),
          ...columnsOf(input),
          ...sumsOf(input.extraCost, lines),
          lines: { create: lines },
        },
      });
      await this.audit.write(tx, actor, {
        action: 'created',
        entity: asEntity(purchase),
      });
      return purchase.id;
    });
    return this.one(id);
  }

  async update(id: string, input: PurchaseUpdate, actor: Actor) {
    const lines = this.linesOf(await this.catalog.read(), input.lines);
    await this.prisma.$transaction(async (tx) => {
      const before = await lockDraft(tx, id, input.version);
      await assertSupplier(tx, input.supplierId, before.supplierId);
      const after = await tx.purchase.update({
        where: { id },
        data: {
          ...columnsOf(input),
          ...sumsOf(input.extraCost, lines),
          lines: { deleteMany: {}, create: lines },
          version: { increment: 1 },
        },
      });
      await this.audit.write(tx, actor, {
        action: 'updated',
        entity: asEntity(after),
        changes: changedFields(['day', 'pieces'], before, after),
      });
    });
    return this.one(id);
  }

  /** The goods are here: into the stock, and into what a piece costs. Works once. */
  async receive(id: string, version: number, actor: Actor) {
    const by = actor.staff.name;
    await this.catalog.exclusive(async (tx, catalog) => {
      const purchase = await lockDraft(tx, id, version);
      const lines = await tx.purchaseLine.findMany({
        where: { purchaseId: id },
        orderBy: { position: 'asc' },
      });
      // A colour or size the shop took away: they change the draft first.
      if (lines.some((line) => !findSku(catalog, line)))
        throw badChoice('lines');
      const share = purchase.extraCost / purchase.pieces;
      for (const productId of new Set(lines.map((line) => line.productId))) {
        const product = catalog.all.find((entry) => entry.id === productId)!;
        const qty = product.skus.reduce((sum, sku) => sum + sku.qty, 0);
        const cost = averageCost(
          { qty, cost: product.cost },
          lines
            .filter((line) => line.productId === productId)
            .map((line) => ({ qty: line.qty, cost: line.cost + share })),
        );
        await tx.product.update({ where: { id: productId }, data: { cost } });
      }
      await moveStock(
        tx,
        lines.map((line) => ({ ...line, change: line.qty })),
        { reason: 'purchase', by, note: purchase.number },
      );
      await this.catalog.markChanged(tx);
      await tx.purchase.update({
        where: { id },
        data: {
          status: 'received',
          receivedAt: new Date(),
          receivedBy: by,
          version: { increment: 1 },
        },
      });
      await this.audit.write(tx, actor, {
        action: 'received',
        entity: asEntity(purchase),
        changes: [
          { field: 'pieces', before: null, after: String(purchase.pieces) },
        ],
      });
    });
    return this.one(id);
  }

  async cancel(id: string, version: number, actor: Actor) {
    await this.prisma.$transaction(async (tx) => {
      const purchase = await lockDraft(tx, id, version);
      await tx.purchase.update({
        where: { id },
        data: { status: 'cancelled', version: { increment: 1 } },
      });
      await this.audit.write(tx, actor, {
        action: 'changedStatus',
        entity: asEntity(purchase),
        changes: [{ field: 'status', before: 'draft', after: 'cancelled' }],
      });
    });
    return this.one(id);
  }

  /** With the names of today: they outlive the product. */
  private linesOf(catalog: Catalog, lines: PurchaseCreate['lines']): NewLine[] {
    return lines.map(({ skuId, qty, cost }, position) => {
      const sku = catalog.skus.get(skuId);
      if (!sku) throw badChoice('lines');
      return {
        position,
        ...keyOf(sku),
        name: sku.product.name,
        options: optionsOf(catalog, sku),
        qty,
        cost,
      };
    });
  }
}

const purchaseNotFound = () => notFound('This purchase does not exist.');

const columnsOf = ({ supplierId, date, extraCost, note }: PurchaseCreate) => ({
  supplierId,
  day: date,
  extraCost,
  note,
});

async function lockDraft(
  tx: Tx,
  id: string,
  version: number,
): Promise<Purchase> {
  await tx.$queryRaw`SELECT 1 FROM "Purchase" WHERE "id" = ${id} FOR UPDATE`;
  const purchase = await tx.purchase.findFirst({
    where: { id, deletedAt: null },
  });
  if (!purchase) throw purchaseNotFound();
  if (purchase.status !== 'draft') throw purchaseClosed();
  if (purchase.version !== version) throw versionConflict('purchase');
  return purchase;
}

/** One that is switched off stays on the purchases that have it. */
async function assertSupplier(tx: Tx, id: string, kept?: string) {
  const supplier = await tx.supplier.findFirst({
    where: { id, deletedAt: null },
  });
  if (!supplier || (!supplier.active && id !== kept))
    throw badChoice('supplierId');
}
