import type { Prisma } from '../../generated/prisma/client.js';
import type { StockReason } from '../../generated/prisma/enums.js';
import { conflict } from '../../core/store-api/store-error.js';
import { skuKey, type SkuKey } from '../catalog/sku.js';
import { notify } from '../notifications/notify.js';

type Tx = Prisma.TransactionClient;

/** Pieces added to one colour and size; less than 0 are taken out. */
export type StockMove = SkuKey & { change: number };

/** Why, and who did it: kept with every change. */
export interface StockCause {
  reason: StockReason;
  /** A staff member's name; null: a customer's order. */
  by: string | null;
  order?: { id: string; number: string };
  note?: string;
  /** The size is going, not running out: nobody has to refill it. */
  quiet?: boolean;
}

const keyText = ({ productId, colour, size }: SkuKey) =>
  JSON.stringify([productId, colour, size]);

/** "White · M" */
export const optionsText = (colour: string, size: string) =>
  `${colour} · ${size}`;

/**
 * The only way stock changes: each change is in the stock history, or didn't happen. Only inside
 * CatalogStore.write, or inside `exclusive` with `markChanged`. OUT_OF_STOCK when a piece isn't
 * there to take; a colour or size the product no longer has has no stock to go back to.
 */
export async function moveStock(
  tx: Tx,
  moves: StockMove[],
  { reason, by, order, note, quiet = false }: StockCause,
): Promise<void> {
  const merged = new Map<string, StockMove>();
  for (const move of moves) {
    const key = keyText(move);
    const change = (merged.get(key)?.change ?? 0) + move.change;
    merged.set(key, { ...skuKey(move), change });
  }
  const changes = [...merged.values()].filter(({ change }) => change !== 0);
  if (changes.length === 0) return;

  const [products, colours] = await namesFor(tx, changes);
  const rows: Prisma.StockChangeCreateManyInput[] = [];
  for (const move of changes) {
    const { change, ...key } = move;
    const [sku] = await tx.productSku.updateManyAndReturn({
      where: { ...key, ...(change < 0 && { qty: { gte: -change } }) },
      data: { qty: { increment: change } },
    });
    if (!sku) {
      if (change < 0) throw conflict('OUT_OF_STOCK', 'Some items are gone.');
      continue;
    }
    const product = products.get(key.productId);
    const name = product?.name ?? key.productId;
    const options = optionsText(
      colours.get(key.colour) ?? key.colour,
      key.size,
    );
    rows.push({
      ...key,
      name,
      options,
      change,
      left: sku.qty,
      reason,
      by,
      orderId: order?.id,
      orderNumber: order?.number,
      note: note || null,
    });
    const limit = product?.lowStockThreshold ?? 0;
    if (!quiet && change < 0 && sku.qty <= limit && sku.qty - change > limit)
      await notify(tx, {
        kind: 'lowStock',
        targetId: key.productId,
        label: `${name}, ${options}`,
      });
  }
  await tx.stockChange.createMany({ data: rows });
}

async function namesFor(tx: Tx, keys: SkuKey[]) {
  const products = await tx.product.findMany({
    where: { id: { in: keys.map(({ productId }) => productId) } },
    select: { id: true, name: true, lowStockThreshold: true },
  });
  const colours = await tx.colour.findMany({
    where: { code: { in: keys.map(({ colour }) => colour) } },
    select: { code: true, name: true },
  });
  return [
    new Map(products.map((product) => [product.id, product])),
    new Map(colours.map(({ code, name }) => [code, name])),
  ] as const;
}
