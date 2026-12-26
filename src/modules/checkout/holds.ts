import type { Checkout, Prisma } from '../../generated/prisma/client.js';
import type { Catalog } from '../catalog/catalog.types.js';
import {
  findSku,
  offerOf,
  sameSku,
  skuKey,
  type SkuKey,
} from '../catalog/sku.js';
import type { Settings } from '../content/content.schemas.js';

// Holding stock: while a checkout is held, its pieces can't go to anyone else. A hold is no row of
// its own but the lines of an open checkout whose `heldUntil` is ahead, so it ends by itself. Only
// inside CatalogStore.exclusive: checking and holding have to be one step.

const MINUTE = 60_000;

type Hold = Pick<Checkout, 'holdStartedAt' | 'heldUntil'>;

export const isHeld = ({ heldUntil }: Pick<Hold, 'heldUntil'>, now: Date) =>
  heldUntil > now;

/**
 * A guest gets a few minutes, started again by each finished screen, up to a limit; a signed-in
 * customer gets the limit at once. A hold that ran out starts anew.
 */
export function holdTimes(
  current: Hold | null,
  signedIn: boolean,
  { guestHoldMinutes, maxHoldMinutes }: Settings['checkout'],
  now: Date,
): Hold {
  const holdStartedAt =
    current && isHeld(current, now) ? current.holdStartedAt : now;
  const latest = holdStartedAt.getTime() + maxHoldMinutes * MINUTE;
  const until = signedIn
    ? latest
    : Math.min(now.getTime() + guestHoldMinutes * MINUTE, latest);
  return { holdStartedAt, heldUntil: new Date(until) };
}

/** How many pieces of each of these other open checkouts hold. */
export async function heldByOthers(
  tx: Prisma.TransactionClient,
  checkoutId: string | null,
  lines: SkuKey[],
  now: Date,
): Promise<(line: SkuKey) => number> {
  const held = await tx.checkoutLine.groupBy({
    by: ['productId', 'colour', 'size'],
    where: {
      OR: lines.map(skuKey),
      checkout: {
        status: 'open',
        heldUntil: { gt: now },
        ...(checkoutId && { id: { not: checkoutId } }),
      },
    },
    _sum: { qty: true },
  });
  return (line) => held.find((row) => sameSku(row, line))?._sum.qty ?? 0;
}

/** Whether the shop sells all of these and nobody else holds them. */
export async function areFree(
  tx: Prisma.TransactionClient,
  catalog: Catalog,
  checkoutId: string | null,
  lines: (SkuKey & { qty: number })[],
  now: Date,
): Promise<boolean> {
  const held = await heldByOthers(tx, checkoutId, lines, now);
  return lines.every((line) => {
    const sku = findSku(catalog, line);
    if (!sku || line.qty > offerOf(catalog, sku, now).maxQty) return false;
    return sku.qty - held(line) >= line.qty;
  });
}
