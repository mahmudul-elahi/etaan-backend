import type { Settings } from '../content/content.schemas.js';
import { deliveryTo, isDeliveredFree } from './delivery.js';

/** What a customer pays. Items at their prices → discount → delivery. */
export interface Amounts {
  subtotal: number;
  /** Off the items. */
  discount: number;
  deliveryFee: number;
  /** The fee a free-delivery code took off. */
  deliverySaved: number;
  total: number;
}

export function amountsFor(
  setting: Settings['delivery'],
  districtCode: string,
  subtotal: number,
  { discount = 0, freeDelivery = false } = {},
): Amounts {
  const items = subtotal - discount;
  const fee = isDeliveredFree(setting, items)
    ? 0
    : deliveryTo(setting, districtCode).fee;
  const deliverySaved = freeDelivery ? fee : 0;
  const deliveryFee = fee - deliverySaved;
  return {
    subtotal,
    discount,
    deliveryFee,
    deliverySaved,
    total: items + deliveryFee,
  };
}
