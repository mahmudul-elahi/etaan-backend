import { env } from '../../core/config/env.validation.js';
import type { Prisma, User } from '../../generated/prisma/client.js';
import type { Catalog, CatalogSku } from '../catalog/catalog.types.js';
import { money } from '../catalog/product-facts.js';
import { findSku, toLineItem, type SkuKey } from '../catalog/sku.js';
import type { Settings } from '../content/content.schemas.js';
import { addressSchema, type Address } from '../orders/address.js';
import { deliveryFee, deliveryTo } from '../orders/delivery.js';

/** What a checkout is made of. */
export const checkoutRows = {
  lines: { orderBy: { position: 'asc' } },
  order: { select: { id: true } },
} satisfies Prisma.CheckoutInclude;

export type FullCheckout = Prisma.CheckoutGetPayload<{
  include: typeof checkoutRows;
}>;

export interface CheckoutRules {
  delivery: Settings['delivery'];
  checkout: Settings['checkout'];
}

/** The saved address; null as well when an older version of the app saved it in another shape. */
export const addressIn = ({
  address,
}: Pick<FullCheckout, 'address'>): Address | null =>
  addressSchema.safeParse(address).data ?? null;

/**
 * The money the customer was shown last. The fee is null until there is an address; one from before
 * fees were kept is worked out again.
 */
export function amountsOf(checkout: FullCheckout, { delivery }: CheckoutRules) {
  const subtotal = checkout.lines.reduce(
    (sum, { price, qty }) => sum + price * qty,
    0,
  );
  const { discountCode: code, discountAmount: amount } = checkout;
  const items = subtotal - amount;
  const address = addressIn(checkout);
  const fee =
    address &&
    (checkout.fee ?? deliveryFee(delivery, address.districtCode, items));
  return {
    subtotal,
    discount: code === null ? null : { code, amount },
    fee,
    total: items + (fee ?? 0),
  };
}

/**
 * With COD_PHONE_CODE, cash on delivery needs a phone that works: confirmed by a code in this
 * checkout, or the same number the signed-in customer confirmed for their account.
 */
export function needsPhoneCode(
  checkout: FullCheckout,
  user: User | null,
): boolean {
  if (!env().COD_PHONE_CODE) return false;
  const phone = addressIn(checkout)?.phone;
  const isConfirmed =
    phone !== undefined &&
    (checkout.verifiedPhone === phone ||
      (user !== null && user.phoneVerified && user.phone === phone));
  return !isConfirmed;
}

/** The items, at the prices the customer was shown. */
export const shownLines = (
  catalog: Catalog,
  { lines }: Pick<FullCheckout, 'lines'>,
) =>
  lines.flatMap((line) => {
    const sku = skuNow(catalog, line);
    if (!sku) return [];
    return [
      {
        ...toLineItem(catalog, sku),
        qty: line.qty,
        unitPrice: money(line.price),
        lineTotal: money(line.price * line.qty),
      },
    ];
  });

/** What the storefront's three screens show. `step` is the first one that isn't finished. */
export function toSession(
  catalog: Catalog,
  checkout: FullCheckout,
  rules: CheckoutRules,
  user: User | null,
) {
  const address = addressIn(checkout);
  const { subtotal, discount, fee, total } = amountsOf(checkout, rules);
  const { codMaxAmount } = rules.checkout;
  const canPayCash = total <= codMaxAmount;
  const zone = address && deliveryTo(rules.delivery, address.districtCode);
  const paymentDone =
    checkout.paymentMethod !== null &&
    canPayCash &&
    !needsPhoneCode(checkout, user);
  return {
    id: checkout.id,
    status: checkout.status,
    orderId: checkout.order?.id ?? null,
    step: !address ? 'address' : paymentDone ? 'review' : 'payment',
    heldUntil: checkout.heldUntil.toISOString(),
    lines: shownLines(catalog, checkout),
    address,
    customer: user && {
      name: `${user.firstName} ${user.lastName}`.trim(),
      phone: user.phone,
      email: user.email,
    },
    delivery: zone && {
      zone: zone.id,
      zoneName: zone.name,
      etaDays: zone.etaDays,
    },
    pricing: {
      subtotal: money(subtotal),
      discount: discount && {
        code: discount.code,
        amount: money(discount.amount),
      },
      delivery: fee === null ? null : money(fee),
      total: money(total),
    },
    paymentMethods: [{ id: 'cod', available: canPayCash }],
    paymentMethod: checkout.paymentMethod,
    codMaxAmount: money(codMaxAmount),
  };
}

/** The colour or size may have been taken off the product since: the checkout still shows it. */
function skuNow(catalog: Catalog, line: SkuKey): CatalogSku | undefined {
  const sku = findSku(catalog, line);
  if (sku) return sku;
  const product = catalog.all.find(({ id }) => id === line.productId);
  const { productId, colour, size } = line;
  return (
    product && {
      id: `${productId}-${colour}-${size}`,
      product,
      colour,
      size,
      qty: 0,
    }
  );
}
