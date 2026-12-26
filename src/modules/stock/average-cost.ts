interface Pieces {
  qty: number;
  /** Poisha a piece. */
  cost: number;
}

/**
 * What a piece costs the shop after a delivery: the average of what was there and what came, to
 * whole Taka. Without a known cost of the old pieces, the new one counts for all.
 */
export function averageCost(
  old: { qty: number; cost: number | null },
  arrived: Pieces[],
): number {
  const known = old.cost === null ? [] : [{ qty: old.qty, cost: old.cost }];
  const all = [...known, ...arrived];
  const pieces = all.reduce((sum, { qty }) => sum + qty, 0);
  const worth = all.reduce((sum, { qty, cost }) => sum + qty * cost, 0);
  return Math.round(worth / pieces / 100) * 100;
}
