import type {
  DeliveryStatus,
  MoneyStatus,
} from '../../generated/prisma/enums.js';
import type { Permission } from '../staff/permissions.js';

/** Which step a parcel can take from where it is. */
const NEXT: Record<DeliveryStatus, DeliveryStatus[]> = {
  placed: ['confirmed', 'cancelled'],
  confirmed: ['packed', 'cancelled'],
  packed: ['shipped', 'cancelled'],
  shipped: ['delivered', 'delivery_failed'],
  delivery_failed: ['shipped', 'returned'],
  delivered: [],
  returned: [],
  cancelled: [],
};

export const canMove = (from: DeliveryStatus, to: DeliveryStatus) =>
  NEXT[from].includes(to);

/** Taking an order on, calling off one that is being prepared, and the everyday steps. */
export function permissionFor(
  from: DeliveryStatus,
  to: DeliveryStatus,
): Permission {
  if (to === 'confirmed') return 'orders.approve';
  if (to === 'cancelled' && from !== 'placed') return 'orders.cancel';
  return 'orders.edit';
}

/** What a step says about the money; undefined: nothing. */
export const moneyAfter = (to: DeliveryStatus): MoneyStatus | undefined => {
  if (to === 'delivered') return 'collected';
  return bringsStockBack(to) ? 'nothing_due' : undefined;
};

/** Both are the end of the order, so it happens once. */
export const bringsStockBack = (to: DeliveryStatus) =>
  to === 'cancelled' || to === 'returned';

/** Until the parcel is with the courier, its address can change. */
export const isWithShop = (status: DeliveryStatus) =>
  status === 'placed' || status === 'confirmed' || status === 'packed';
