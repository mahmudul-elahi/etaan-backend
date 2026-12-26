import type { Prisma } from '../../generated/prisma/client.js';
import { money } from '../catalog/product-facts.js';

export const purchaseRows = {
  supplier: { select: { id: true, name: true } },
} satisfies Prisma.PurchaseInclude;

export const toPurchaseRow = (
  purchase: Prisma.PurchaseGetPayload<{ include: typeof purchaseRows }>,
) => ({
  id: purchase.id,
  number: purchase.number,
  status: purchase.status,
  supplier: purchase.supplier,
  date: purchase.day,
  pieces: purchase.pieces,
  total: money(purchase.total),
});
