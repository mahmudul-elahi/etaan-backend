import { conflict } from '../../core/store-api/store-error.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { skuKey, type SkuKey } from '../catalog/sku.js';

// Orders take stock and bring it back. Both only inside CatalogStore.exclusive, with markChanged.

type Tx = Prisma.TransactionClient;
type Pieces = SkuKey & { qty: number };

export async function takeStock(tx: Tx, lines: Pieces[]): Promise<void> {
  for (const line of lines) {
    const { count } = await tx.productSku.updateMany({
      where: { ...skuKey(line), qty: { gte: line.qty } },
      data: { qty: { decrement: line.qty } },
    });
    // The hold was checked before; this is for stock changed around CatalogStore.
    if (count === 0) throw conflict('OUT_OF_STOCK', 'Some items are gone.');
  }
}

/** A colour or size the product no longer has has no stock to go back to. */
export async function returnStock(tx: Tx, lines: Pieces[]): Promise<void> {
  for (const line of lines)
    await tx.productSku.updateMany({
      where: skuKey(line),
      data: { qty: { increment: line.qty } },
    });
}
