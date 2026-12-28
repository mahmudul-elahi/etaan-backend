import { badChoice, conflict } from '../../core/store-api/store-error.js';
import type { OrderLine, Prisma } from '../../generated/prisma/client.js';
import type { Catalog, CatalogSku, Sale } from '../catalog/catalog.types.js';
import { priceAt, skuId } from '../catalog/product-facts.js';
import { colourOf } from '../catalog/shop-options.js';
import {
  keyOf,
  offerOf,
  photoOf,
  skuKey,
  type SkuKey,
} from '../catalog/sku.js';
import { heldByOthers } from '../checkout/holds.js';
import type { WantedLine } from './order.schemas.js';

type Tx = Prisma.TransactionClient;

/** Copies of everything an order shows of an item: nothing here changes when the product does. */
export function snapshotOf(
  catalog: Catalog,
  sku: CatalogSku,
  {
    qty,
    price,
    onSale,
    discounted = null,
  }: {
    qty: number;
    price: number;
    onSale: boolean;
    /** Whether the order's code is for it; null: the order has no code. */
    discounted?: boolean | null;
  },
) {
  const { product, colour, size } = sku;
  const { mediaId, src, alt, width, height } = photoOf(sku);
  return {
    ...keyOf(sku),
    slug: product.slug,
    name: product.name,
    colourName: colourOf(catalog.options, colour).name,
    size,
    qty,
    unitPrice: price,
    onSale,
    discounted,
    cost: product.cost,
    mediaId,
    src,
    alt,
    width,
    height,
  };
}

/** An item staff want on an order, with what it costs and how many there are. */
export interface DeskLine extends SkuKey {
  skuId: string;
  /** Null when the shop doesn't have it any more, but the order does. */
  sku: CatalogSku | null;
  /** The same item on the order that is being changed. */
  was: OrderLine | null;
  qty: number;
  price: number;
  onSale: boolean;
  /** The most this order can have of it. */
  available: number;
}

/**
 * Today's price and stock of what staff ask for. What is on the order already keeps the price that
 * was agreed, and its own pieces are free for it.
 */
export async function deskLines(
  tx: Tx,
  catalog: Catalog,
  wanted: WantedLine[],
  own: OrderLine[],
  now: Date,
): Promise<DeskLine[]> {
  const lines = wanted.map((line) => {
    const sku = catalog.skus.get(line.skuId) ?? null;
    const was =
      own.find(
        ({ productId, colour, size }) =>
          skuId(productId, colour, size) === line.skuId,
      ) ?? null;
    const key = sku ? keyOf(sku) : was && skuKey(was);
    if (!key) throw badChoice('lines');
    return { ...line, sku, was, key };
  });
  const held = await heldByOthers(
    tx,
    null,
    lines.map(({ key }) => key),
    now,
  );
  return lines.map(({ key, sku, was, ...line }) => {
    const offer = sku && offerOf(catalog, sku, now);
    const has = was?.qty ?? 0;
    const free =
      sku && offer && offer.status !== 'unavailable'
        ? Math.max(0, sku.qty - held(key))
        : 0;
    const sale = sku && runningSale(catalog, sku, now);
    return {
      ...line,
      ...key,
      sku,
      was,
      price: was?.unitPrice ?? offer!.price,
      onSale: was?.onSale ?? offer!.onSale,
      available: Math.max(
        has,
        Math.min(has + free, sale?.perCustomerLimit ?? Infinity),
      ),
    };
  });
}

export function assertAvailable(lines: DeskLine[]): void {
  const missing = lines.filter(({ qty, available }) => qty > available);
  if (missing.length > 0)
    throw conflict('OUT_OF_STOCK', 'There are not that many.', {
      skuIds: missing.map((line) => line.skuId),
    });
}

/** The flash sale this item's price comes from now. */
function runningSale(
  catalog: Catalog,
  sku: CatalogSku,
  now: Date,
): Sale | undefined {
  const { flashSaleId } = priceAt(catalog, sku.product, now);
  return catalog.sales.find(({ id }) => id === flashSaleId);
}

/** A flash sale's limit counts what this number has ordered in it already. */
export async function assertFlashLimits(
  tx: Tx,
  catalog: Catalog,
  phone: string,
  lines: { sku: CatalogSku; qty: number }[],
  now: Date,
): Promise<void> {
  for (const { sku, qty } of lines) {
    const sale = runningSale(catalog, sku, now);
    if (!sale) continue;
    const { _sum: bought } = await tx.orderLine.aggregate({
      where: {
        ...keyOf(sku),
        order: {
          phone,
          placedAt: { gte: sale.startsAt },
          status: { not: 'cancelled' },
        },
      },
      _sum: { qty: true },
    });
    if ((bought.qty ?? 0) + qty > sale.perCustomerLimit)
      throw conflict(
        'QTY_LIMIT',
        `Only ${sale.perCustomerLimit} of each item per customer in this sale.`,
      );
  }
}
