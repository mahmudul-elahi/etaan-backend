import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service.js';
import { newId } from '../../core/store-api/new-id.js';
import {
  conflict,
  notFound,
  StoreError,
} from '../../core/store-api/store-error.js';
import { DAY } from '../../core/time/dhaka-day.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { PaymentMethod } from '../../generated/prisma/enums.js';
import { CartService } from '../cart/cart.service.js';
import { CatalogStore } from '../catalog/catalog.store.js';
import type { Catalog } from '../catalog/catalog.types.js';
import { pathsOf } from '../catalog/category-tree.js';
import { priceAt } from '../catalog/product-facts.js';
import { findSku, keyOf, type SkuKey } from '../catalog/sku.js';
import { ShopSettingsService } from '../content/shop-settings.service.js';
import { isBlocked } from '../customers/customer-records.js';
import type { Address } from '../orders/address.js';
import { deliveryTo } from '../orders/delivery.js';
import { assertFlashLimits } from '../orders/order-lines.js';
import { OrderMessagesService } from '../orders/order-messages.service.js';
import { amountsFor } from '../orders/order-pricing.js';
import { OrdersService } from '../orders/orders.service.js';
import {
  checkCode,
  isDiscounted,
  subtotalOf,
  type PricedLine,
} from '../promotions/discount-rules.js';
import { ownerOf, type Shopper } from '../store-auth/shopper.guard.js';
import { StoreOtpService } from '../store-auth/store-otp.service.js';
import {
  addressIn,
  amountsOf,
  checkoutRows,
  needsPhoneCode,
  toSession,
  type CheckoutRules,
  type FullCheckout,
} from './checkout-view.js';
import { areFree, holdTimes, isHeld } from './holds.js';

type Tx = Prisma.TransactionClient;

/** One step of a checkout, while no other checkout and no change of stock can come between. */
interface Step {
  tx: Tx;
  catalog: Catalog;
  rules: CheckoutRules;
  shopper: Shopper;
  now: Date;
}

const incomplete = () =>
  conflict('CHECKOUT_INCOMPLETE', 'Finish the earlier screens first.');
const codLimit = () =>
  conflict('COD_LIMIT', 'This is too much for cash on delivery.');
const confirmPhone = () =>
  conflict('COD_OTP_REQUIRED', 'Confirm the phone number first.');
const reservationExpired = () =>
  conflict('RESERVATION_EXPIRED', 'Some items are not available any more.');

/**
 * From a bag to an order: address, payment, review, place. Everything that looks at stock runs in
 * `CatalogStore.exclusive`, one at a time.
 */
@Injectable()
export class CheckoutService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogStore,
    private readonly settings: ShopSettingsService,
    private readonly cart: CartService,
    private readonly orders: OrdersService,
    private readonly messages: OrderMessagesService,
    private readonly otp: StoreOtpService,
  ) {}

  /** Holds what is in the bag now. Whoever has an open checkout goes on with that one. */
  start(shopper: Shopper) {
    const owner = ownerOf(shopper);
    return this.step(shopper, async (step) => {
      const { tx, catalog, rules, now } = step;
      const bag = await this.cart.lines(tx, catalog, owner, now);
      if (bag.length === 0) throw conflict('CART_EMPTY', 'The bag is empty.');
      if (bag.some(({ offer }) => offer.status !== 'ok'))
        throw conflict('OUT_OF_STOCK', 'Some items cannot be bought now.');

      const open = await this.resume(step);
      const lines = bag.map(({ sku, qty, offer }, position) => ({
        position,
        ...keyOf(sku),
        qty,
        price: offer.price,
      }));
      if (!(await areFree(tx, catalog, open?.id ?? null, lines, now)))
        throw conflict('OUT_OF_STOCK', 'Someone else is buying the last ones.');

      const address = open && addressIn(open);
      const priced = await this.price(
        step,
        lines,
        address,
        await this.cart.code(tx, owner),
      );
      const data = {
        ...holdTimes(open, shopper.user !== null, rules.checkout, now),
        userId: shopper.user?.id,
        sessionHash: shopper.sessionHash,
        paymentMethod: null,
        ...shownAmounts(rules, priced, address),
        // They are back.
        result: 'open' as const,
        resultBy: null,
        notifiedAt: null,
      };
      const createMany = { data: lines };
      return this.show(
        step,
        open
          ? await tx.checkout.update({
              where: { id: open.id },
              data: { ...data, lines: { deleteMany: {}, createMany } },
              include: checkoutRows,
            })
          : await tx.checkout.create({
              data: { id: newId('co'), ...data, lines: { createMany } },
              include: checkoutRows,
            }),
      );
    });
  }

  /** Never extends the hold, so a forgotten tab can't keep stock from others. */
  async view(shopper: Shopper, id: string) {
    const [catalog, rules, checkout] = await Promise.all([
      this.catalog.read(),
      this.rules(),
      this.find(this.prisma, shopper, id),
    ]);
    return toSession(catalog, checkout, rules, shopper.user);
  }

  setAddress(shopper: Shopper, id: string, address: Address) {
    return this.step(shopper, async (step) => {
      const checkout = await this.findOpen(step.tx, shopper, id);
      return this.show(step, await this.finish(step, checkout, { address }));
    });
  }

  /** The number comes from the saved address, never from this call. */
  async sendPhoneCode(shopper: Shopper, id: string) {
    const phone = await this.phoneOf(shopper, id);
    return this.otp.send(phone, 'cod');
  }

  async verifyPhoneCode(shopper: Shopper, id: string, code: string) {
    const phone = await this.phoneOf(shopper, id);
    await this.otp.check(phone, code, 'cod');
    // For the number the code went to: another tab may have changed the address meanwhile.
    await this.prisma.checkout.update({
      where: { id },
      data: { verifiedPhone: phone.value },
    });
    return this.view(shopper, id);
  }

  setPaymentMethod(shopper: Shopper, id: string, method: PaymentMethod) {
    return this.step(shopper, async (step) => {
      const checkout = await this.findOpen(step.tx, shopper, id);
      if (!addressIn(checkout)) throw incomplete();
      if (!isWithinCodLimit(checkout, step.rules)) throw codLimit();
      if (needsPhoneCode(checkout, shopper.user)) throw confirmPhone();
      return this.show(
        step,
        await this.finish(step, checkout, { paymentMethod: method }),
      );
    });
  }

  /**
   * Makes the order. One checkout makes one order, however often and with whatever key it is asked
   * for: pressing twice, reloading and retrying after a lost answer all end here.
   */
  async placeOrder(
    shopper: Shopper,
    id: string,
    idempotencyKey: string | undefined,
  ): Promise<{ orderId: string }> {
    const result = await this.step(shopper, async (step) => {
      const { tx, catalog, rules, now } = step;
      const checkout = await this.find(tx, shopper, id);
      if (checkout.order) return { orderId: checkout.order.id, isNew: false };
      if (checkout.status === 'placed') throw notFound('Not found.');
      if (!idempotencyKey)
        throw new StoreError(
          422,
          'VALIDATION_FAILED',
          'The Idempotency-Key is missing.',
        );
      const address = addressIn(checkout);
      const { paymentMethod } = checkout;
      if (!address || !paymentMethod) throw incomplete();
      if (needsPhoneCode(checkout, shopper.user)) throw confirmPhone();

      if (await isBlocked(tx, address.phone))
        throw conflict('PHONE_BLOCKED', 'This number cannot order here.');
      const userId = shopper.user?.id ?? checkout.userId;
      await assertUnderLimits(tx, rules, address.phone, userId, now);

      if (!(await areFree(tx, catalog, id, checkout.lines, now)))
        throw isHeld(checkout, now)
          ? conflict('OUT_OF_STOCK', 'Some items are gone.')
          : reservationExpired();

      const lines = checkout.lines.map((line) => {
        // There: `areFree` just looked at each.
        const sku = findSku(catalog, line)!;
        const { currentPrice: price, currentCompareAt } = priceAt(
          catalog,
          sku.product,
          now,
        );
        return { ...line, sku, price, onSale: currentCompareAt !== null };
      });
      await assertFlashLimits(tx, catalog, address.phone, lines, now);
      // The code is checked again here, where nobody else can use it at the same moment.
      const priced = await this.price(
        step,
        lines,
        address,
        checkout.discountCode,
      );
      const amounts = amountsFor(
        rules.delivery,
        address.districtCode,
        priced.subtotal,
        priced,
      );
      if (
        lines.some(({ price }, i) => price !== checkout.lines[i]?.price) ||
        priced.code !== checkout.discountCode ||
        priced.discount !== checkout.discountAmount ||
        (checkout.fee !== null && amounts.deliveryFee !== checkout.fee)
      ) {
        // The customer sees the new prices and says yes to them first. Saved, so not thrown here.
        for (const { position, price } of lines)
          await tx.checkoutLine.update({
            where: { checkoutId_position: { checkoutId: id, position } },
            data: { price },
          });
        await this.finish(step, checkout, {});
        return 'price changed' as const;
      }
      if (!isWithinCodLimit(checkout, rules)) throw codLimit();

      const { code, codeId } = priced;
      const order = await this.orders.create(tx, catalog, {
        source: 'web',
        by: null,
        checkoutId: id,
        userId,
        sessionHash: checkout.sessionHash,
        address,
        paymentMethod,
        delivery: deliveryTo(rules.delivery, address.districtCode),
        lines: lines.map((line, i) => ({
          ...line,
          discounted: priced.discounted[i],
        })),
        amounts,
        discount: code === null ? null : { id: codeId, code },
      });
      await this.catalog.markChanged(tx);
      // Placed, so it holds nothing any more.
      await tx.checkout.update({
        where: { id },
        data: { status: 'placed', userId },
      });
      await this.cart.removeOrdered(tx, ownerOf(shopper), lines);
      return { orderId: order.id, isNew: true };
    });

    if (result === 'price changed')
      throw conflict('PRICE_CHANGED', 'Some prices have changed.');
    const { orderId, isNew } = result;
    if (isNew) await this.messages.send(orderId);
    return { orderId };
  }

  private async rules(): Promise<CheckoutRules> {
    const [delivery, checkout] = await Promise.all([
      this.settings.get('delivery'),
      this.settings.get('checkout'),
    ]);
    return { delivery, checkout };
  }

  private async step<T>(
    shopper: Shopper,
    work: (step: Step) => Promise<T>,
  ): Promise<T> {
    const rules = await this.rules();
    return this.catalog.exclusive((tx, catalog) =>
      // The time after the wait for the lock, not before it.
      work({ tx, catalog, rules, shopper, now: new Date() }),
    );
  }

  private show(
    { catalog, rules, shopper }: Step,
    checkout: FullCheckout,
  ): ReturnType<typeof toSession> {
    return toSession(catalog, checkout, rules, shopper.user);
  }

  /** Saves a finished screen and holds the items again; saves nothing when they are gone. */
  private async finish(
    step: Step,
    checkout: FullCheckout,
    change: { address?: Address; paymentMethod?: PaymentMethod },
  ): Promise<FullCheckout> {
    const { tx, catalog, rules, shopper, now } = step;
    const { id } = checkout;
    const lines = await tx.checkoutLine.findMany({
      where: { checkoutId: id },
      orderBy: { position: 'asc' },
    });
    if (!(await areFree(tx, catalog, id, lines, now)))
      throw reservationExpired();
    const address = change.address ?? addressIn(checkout);
    const code = await this.cart.code(tx, ownerOf(shopper));
    return tx.checkout.update({
      where: { id },
      data: {
        ...change,
        phone: address?.phone,
        ...shownAmounts(
          rules,
          await this.price(step, lines, address, code),
          address,
        ),
        ...holdTimes(checkout, shopper.user !== null, rules.checkout, now),
        // Signed in on the way: from here on it is the customer's.
        userId: shopper.user?.id,
      },
      include: checkoutRows,
    });
  }

  /** Items at these prices → code. A code that doesn't work now takes nothing off. */
  private async price(
    { tx, catalog, now }: Step,
    lines: (SkuKey & Omit<PricedLine, 'onSale' | 'categories'>)[],
    address: Address | null,
    code: string | null,
  ) {
    const priced = lines.map((line) => {
      const sku = findSku(catalog, line);
      return {
        ...line,
        onSale:
          sku !== undefined &&
          priceAt(catalog, sku.product, now).currentCompareAt !== null,
        categories: sku ? pathsOf(catalog, sku.product) : [],
      };
    });
    const found = code
      ? await checkCode(tx, code, priced, {
          phone: address?.phone ?? null,
          now,
        })
      : null;
    const used = found?.ok ? found : null;
    return {
      subtotal: subtotalOf(priced),
      code: used?.discount.code ?? null,
      codeId: used?.discount.id,
      discount: used?.amount ?? 0,
      freeDelivery: used?.discount.kind === 'free_delivery',
      /** Of each line: whether the code is for it. */
      discounted: priced.map((line) =>
        used ? isDiscounted(used.discount, line) : null,
      ),
    };
  }

  /**
   * The open checkout to go on with. A customer who signed in after starting as a guest takes that
   * one over, or lets go of it when they have their own: they must not compete with themselves.
   */
  private async resume({ tx, shopper }: Step): Promise<FullCheckout | null> {
    const { user, sessionHash } = shopper;
    const newest = (where: Prisma.CheckoutWhereInput) =>
      tx.checkout.findFirst({
        where: { ...where, status: 'open' },
        include: checkoutRows,
        orderBy: { createdAt: 'desc' },
      });
    const own = user && (await newest({ userId: user.id }));
    const guests = sessionHash
      ? await newest({ sessionHash, userId: null })
      : null;
    if (own && guests) await tx.checkout.delete({ where: { id: guests.id } });
    return own || guests;
  }

  /** Someone else's looks exactly like one that doesn't exist. */
  private async find(
    tx: Tx,
    shopper: Shopper,
    id: string,
  ): Promise<FullCheckout> {
    const { user, sessionHash } = shopper;
    const checkout = await tx.checkout.findUnique({
      where: { id },
      include: checkoutRows,
    });
    const theirs =
      checkout &&
      (user && checkout.userId
        ? checkout.userId === user.id
        : sessionHash !== null && checkout.sessionHash === sessionHash);
    if (!theirs) throw notFound('Not found.');
    return checkout;
  }

  private async findOpen(tx: Tx, shopper: Shopper, id: string) {
    const checkout = await this.find(tx, shopper, id);
    if (checkout.status === 'placed')
      throw conflict('ALREADY_PLACED', 'This order is already placed.');
    return checkout;
  }

  private async phoneOf(shopper: Shopper, id: string) {
    const address = addressIn(await this.findOpen(this.prisma, shopper, id));
    if (!address) throw incomplete();
    return { type: 'phone' as const, value: address.phone };
  }
}

interface Priced {
  subtotal: number;
  code: string | null;
  discount: number;
  freeDelivery: boolean;
}

/** Kept with the checkout: what the customer sees, and has to say yes to again when it changes. */
const shownAmounts = (
  { delivery }: CheckoutRules,
  priced: Priced,
  address: Address | null,
) => ({
  fee: address
    ? amountsFor(delivery, address.districtCode, priced.subtotal, priced)
        .deliveryFee
    : null,
  discountCode: priced.code,
  discountAmount: priced.discount,
});

const isWithinCodLimit = (checkout: FullCheckout, rules: CheckoutRules) =>
  amountsOf(checkout, rules).total <= rules.checkout.codMaxAmount;

/** Counts what was placed, cancelled or not: it is there to stop people ordering for fun. */
async function assertUnderLimits(
  tx: Tx,
  { checkout: limits }: CheckoutRules,
  phone: string,
  userId: string | null,
  now: Date,
): Promise<void> {
  const placedAt = { gt: new Date(now.getTime() - DAY) };
  const byPhone = await tx.order.count({
    where: { phone, paymentMethod: 'cod', placedAt },
  });
  const byAccount = userId
    ? await tx.order.count({ where: { userId, placedAt } })
    : 0;
  if (
    byPhone >= limits.codOrdersPerPhonePerDay ||
    byAccount >= limits.ordersPerAccountPerDay
  )
    throw new StoreError(429, 'ORDER_LIMIT', 'Too many orders in one day.');
}
