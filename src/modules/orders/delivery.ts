import { unavailable } from '../../core/store-api/store-error.js';
import type { Settings } from '../content/content.schemas.js';

type DeliverySetting = Settings['delivery'];

/** The fee, the free-delivery amount and the days come from the settings; which zone is a rule. */
const zoneIdOf = (districtCode: string) =>
  districtCode === 'dhaka' ? 'inside_dhaka' : 'outside_dhaka';

export function deliveryTo(setting: DeliverySetting, districtCode: string) {
  const id = zoneIdOf(districtCode);
  const zone = setting.zones.find((entry) => entry.id === id);
  if (!zone) throw unavailable(`The delivery zone "${id}" is not set.`);
  return zone;
}

/** Free from a certain amount of items, after any discount. */
export const isDeliveredFree = (
  { freeShippingThreshold }: DeliverySetting,
  items: number,
) => items >= freeShippingThreshold;

export const deliveryFee = (
  setting: DeliverySetting,
  districtCode: string,
  items: number,
) =>
  isDeliveredFree(setting, items) ? 0 : deliveryTo(setting, districtCode).fee;
