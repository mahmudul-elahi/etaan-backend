import type { CartLine } from '../../generated/prisma/client.js';
import type { Catalog, CatalogSku } from '../catalog/catalog.types.js';
import { money } from '../catalog/product-facts.js';
import {
  findSku,
  MAX_PER_LINE,
  offerOf,
  toLineItem,
  type Offer,
  type SkuKey,
} from '../catalog/sku.js';

/** A line of a bag with what the shop can do about it now. */
export interface BagLine {
  sku: CatalogSku;
  offer: Offer;
  /** How many they get: what they want, or the most they can have. */
  qty: number;
  wanted: number;
  seenPrice: number;
}

/**
 * The lines as they are today. One whose colour or size the product no longer has is left out:
 * there is nothing to show of it.
 */
export function bagLines(
  catalog: Catalog,
  lines: (SkuKey & Pick<CartLine, 'qty' | 'seenPrice'>)[],
  now: Date,
): BagLine[] {
  return lines.flatMap((line) => {
    const sku = findSku(catalog, line);
    if (!sku) return [];
    const { qty, seenPrice } = line;
    const offer = offerOf(catalog, sku, now);
    const most = offer.status === 'ok' ? offer.maxQty : MAX_PER_LINE;
    return [{ sku, offer, qty: Math.min(qty, most), wanted: qty, seenPrice }];
  });
}

/** The bag as the shop shows it, at today's prices. What can't be bought stays in it and costs 0. */
export function toCartView(catalog: Catalog, id: string, lines: BagLine[]) {
  const rows = lines.map(({ sku, offer, qty, seenPrice }) => {
    const ok = offer.status === 'ok';
    return {
      lineId: sku.id,
      ...toLineItem(catalog, sku),
      qty,
      maxQty: offer.maxQty,
      unitPrice: money(offer.price),
      priceChanged:
        ok && seenPrice !== offer.price ? { from: money(seenPrice) } : null,
      lineTotal: money(ok ? offer.price * qty : 0),
      status: offer.status,
      stockStatus: offer.stockStatus,
    };
  });
  const subtotal = money(
    rows.reduce((sum, row) => sum + row.lineTotal.amount, 0),
  );
  return {
    id,
    lines: rows,
    // The delivery fee needs an address: it comes in at checkout.
    pricing: { subtotal, total: subtotal },
    warnings: lines
      .filter(({ offer, qty, wanted }) => offer.status === 'ok' && qty < wanted)
      .map(({ sku, qty, wanted }) => ({
        code: 'QTY_REDUCED' as const,
        lineId: sku.id,
        requested: wanted,
        applied: qty,
      })),
  };
}
