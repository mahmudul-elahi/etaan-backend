import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service.js';
import {
  holds,
  listOf,
  pageOfAll,
  rowsOf,
  sortRows,
  within,
} from '../../core/store-api/list-query.js';
import { badChoice, conflict } from '../../core/store-api/store-error.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { CatalogStore } from '../catalog/catalog.store.js';
import type { Catalog, CatalogSku } from '../catalog/catalog.types.js';
import { skuId, toImage } from '../catalog/product-facts.js';
import { colourOf } from '../catalog/shop-options.js';
import { keyOf, photoOf, type SkuKey } from '../catalog/sku.js';
import { AuditService, type Actor } from '../staff/audit.service.js';
import { moveStock, optionsText, type StockCause } from './stock-moves.js';
import type {
  StockAdjust,
  StockCount,
  StockHistory,
  StockList,
} from './stock.schemas.js';

const imageOf = (sku: CatalogSku) =>
  sku.product.photos.length > 0 ? toImage(photoOf(sku)) : null;

/** The photo's address, for lists; null when the shop has it no more, or it has none. */
export const thumbOf = (catalog: Catalog, key: SkuKey): string | null => {
  const sku = catalog.skus.get(skuId(key.productId, key.colour, key.size));
  return (sku && imageOf(sku)?.src) ?? null;
};

/** How many there are of everything, and why. */
@Injectable()
export class StockService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogStore,
    private readonly audit: AuditService,
  ) {}

  /** Every colour and size of what the shop sells or prepares; what is archived isn't counted. */
  async list({ q, category, stock, sort, ...page }: StockList) {
    const catalog = await this.catalog.read();
    const rows = [...catalog.skus.values()].filter(
      ({ product, qty, colour, size, id }) =>
        product.status !== 'archived' &&
        (!category ||
          product.categoryPath === category ||
          product.categoryPath.startsWith(`${category}/`)) &&
        (stock !== 'out' || qty === 0) &&
        (stock !== 'low' || (qty > 0 && qty <= product.lowStockThreshold)) &&
        holds(
          q,
          product.name,
          id,
          `${product.name} ${colourOf(catalog.options, colour).name} ${size}`,
          product.skus.find((s) => s.colour === colour && s.size === size)
            ?.barcode ?? '',
        ),
    );
    const { items, ...rest } = pageOfAll(
      sortRows(rows, sort ?? 'name', {
        qty: ({ qty }) => qty,
        name: ({ product }) => product.name,
      }),
      page,
    );
    return {
      items: items.map((sku) => ({
        skuId: sku.id,
        productId: sku.product.id,
        productName: sku.product.name,
        image: imageOf(sku),
        colour: sku.colour,
        size: sku.size,
        qty: sku.qty,
        threshold: sku.product.lowStockThreshold,
      })),
      ...rest,
    };
  }

  async history({ q, reason, sort, page, pageSize, ...days }: StockHistory) {
    const where: Prisma.StockChangeWhereInput = {
      reason,
      at: within(days),
      ...(q && {
        OR: [
          { name: { contains: q, mode: 'insensitive' } },
          { orderNumber: { contains: q.toUpperCase() } },
        ],
      }),
    };
    const order = sort === 'at' ? 'asc' : 'desc';
    const [changes, total, catalog] = await Promise.all([
      this.prisma.stockChange.findMany({
        where,
        orderBy: [{ at: order }, { id: order }],
        ...rowsOf({ page, pageSize }),
      }),
      this.prisma.stockChange.count({ where }),
      this.catalog.read(),
    ]);
    return listOf(
      changes.map((change) => ({
        id: change.id,
        at: change.at.toISOString(),
        item: {
          skuId: skuId(change.productId, change.colour, change.size),
          productId: change.productId,
          name: change.name,
          options: change.options,
          image: thumbOf(catalog, change),
        },
        change: change.change,
        left: change.left,
        reason: change.reason,
        by: change.by,
        order:
          change.orderId && change.orderNumber
            ? { id: change.orderId, number: change.orderNumber }
            : null,
        note: change.note,
      })),
      total,
      { page, pageSize },
    );
  }

  /** What is on the shelf, whatever the shop thought. */
  async count({ lines, note }: StockCount, actor: Actor) {
    const corrected = await this.change(
      lines.map(({ skuId, expected, counted }) => ({
        skuId,
        expected,
        change: counted - expected,
      })),
      { reason: 'count', note },
      actor,
    );
    return { corrected };
  }

  /** Pieces that came or went without an order, and why. */
  async adjust({ lines, reason, note }: StockAdjust, actor: Actor) {
    return { changed: await this.change(lines, { reason, note }, actor) };
  }

  /**
   * All of it or nothing: a piece sold since staff saw the page makes every line wrong. Answers how
   * many lines changed something.
   */
  private change(
    lines: { skuId: string; expected: number; change: number }[],
    cause: Pick<StockCause, 'reason' | 'note'>,
    actor: Actor,
  ): Promise<number> {
    return this.catalog.exclusive(async (tx, catalog) => {
      const seen = lines.map((line) => {
        const sku = catalog.skus.get(line.skuId);
        if (!sku) throw badChoice('lines');
        return { ...line, sku };
      });
      const outdated = seen.filter(({ sku, expected }) => sku.qty !== expected);
      if (outdated.length > 0)
        throw conflict('STOCK_CHANGED', 'The stock has changed meanwhile.', {
          skuIds: outdated.map(({ skuId }) => skuId),
        });
      const changes = seen.filter(({ change }) => change !== 0);
      if (changes.length === 0) return 0;
      await moveStock(
        tx,
        changes.map(({ sku, change }) => ({ ...keyOf(sku), change })),
        { ...cause, by: actor.staff.name },
      );
      await this.catalog.markChanged(tx);
      const products = new Map(
        changes.map(({ sku }) => [sku.product.id, sku.product]),
      );
      await this.audit.write(
        tx,
        actor,
        ...[...products.values()].map(({ id, name }) => ({
          action: 'changedStock' as const,
          entity: { type: 'product', id, label: name },
          changes: changes
            .filter(({ sku }) => sku.product.id === id)
            .map(({ sku, change }) => ({
              field: `stock ${sku.colour} / ${sku.size}`,
              before: String(sku.qty),
              after: String(sku.qty + change),
            })),
        })),
      );
      return changes.length;
    });
  }
}

export const optionsOf = (catalog: Catalog, sku: CatalogSku) =>
  optionsText(colourOf(catalog.options, sku.colour).name, sku.size);
