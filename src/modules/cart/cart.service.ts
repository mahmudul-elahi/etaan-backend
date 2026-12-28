import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import {
  conflict,
  notFound,
  rateLimited,
  refused,
} from '../../core/store-api/store-error.js';
import { DAY } from '../../core/time/dhaka-day.js';
import type { CartLine, Prisma } from '../../generated/prisma/client.js';
import { CatalogStore } from '../catalog/catalog.store.js';
import type { Catalog } from '../catalog/catalog.types.js';
import {
  keyOf,
  offerOf,
  sameSku,
  skuKey,
  type SkuKey,
} from '../catalog/sku.js';
import { money } from '../catalog/product-facts.js';
import { checkCode } from '../promotions/discount-rules.js';
import type { ShopOwner, Shopper } from '../store-auth/shopper.guard.js';
import type { AddItem } from './cart.schemas.js';
import {
  bagLines,
  pricedLines,
  toCartView,
  type BagLine,
} from './cart-view.js';

type Tx = Prisma.TransactionClient;

const LIFETIME = 30 * DAY;
const MAX_LINES = 30;

/**
 * Wrong codes in an hour before all codes are refused for one. A bag is one customer; behind one
 * address there can be a whole mobile network.
 */
const WRONG_CODES = { bag: 10, address: 100 };
const CODES_WINDOW = 3_600_000;

const inOrder = { orderBy: { id: 'asc' } } as const;

/**
 * Bags. A bag stores wishes; whether they can be had, and for how much, is worked out from the
 * catalogue each time. Checkout checks everything again.
 */
@Injectable()
export class CartService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogStore,
    private readonly redis: RedisService,
  ) {}

  async view(owner: ShopOwner) {
    const catalog = await this.catalog.read();
    return this.show(this.prisma, catalog, owner);
  }

  async count(owner: ShopOwner) {
    const { lines } = await this.view(owner);
    return { count: lines.reduce((sum, line) => sum + line.qty, 0) };
  }

  /** Adds to the line of this SKU, if there is one. */
  async add(owner: ShopOwner, { skuId, qty }: AddItem) {
    const catalog = await this.catalog.read();
    const { sku, offer } = buyable(catalog, skuId);
    return this.change(catalog, owner, async (tx, cartId) => {
      const lines = await tx.cartLine.findMany({ where: { cartId } });
      const line = lines.find((row) => sameSku(row, keyOf(sku)));
      const wanted = (line?.qty ?? 0) + qty;
      assertWithin(offer.maxQty, wanted);
      if (!line && bagLines(catalog, lines, new Date()).length >= MAX_LINES)
        throw conflict('CART_FULL', 'The bag is full.');
      const data = { qty: wanted, seenPrice: offer.price };
      if (line) await tx.cartLine.update({ where: { id: line.id }, data });
      else
        await tx.cartLine.create({
          data: { cartId, ...keyOf(sku), ...data },
        });
    });
  }

  /** `lineId` is the SKU's id: a bag has one line of each. */
  async setQty(owner: ShopOwner, lineId: string, qty: number) {
    const catalog = await this.catalog.read();
    return this.change(catalog, owner, async (tx, cartId) => {
      const line = await findLine(tx, catalog, cartId, lineId);
      const { offer } = buyable(catalog, lineId);
      assertWithin(offer.maxQty, qty);
      await tx.cartLine.update({
        where: { id: line.id },
        data: { qty, seenPrice: offer.price },
      });
    });
  }

  async remove(owner: ShopOwner, lineId: string) {
    const catalog = await this.catalog.read();
    return this.change(catalog, owner, async (tx, cartId) => {
      const line = await findLine(tx, catalog, cartId, lineId);
      await tx.cartLine.delete({ where: { id: line.id } });
    });
  }

  /** @param ip where it was typed: guesses are counted for the bag and for the address */
  async setDiscount(owner: ShopOwner, code: string, ip: string | null) {
    const counters = codeCounters(owner, ip);
    for (const { key, max } of counters)
      if (Number((await this.redis.get(key)) ?? 0) >= max)
        throw rateLimited(
          Math.max(1, Math.ceil((await this.redis.client.pttl(key)) / 1000)),
        );
    const catalog = await this.catalog.read();
    const now = new Date();
    const lines = await this.lines(this.prisma, catalog, owner, now);
    const found = await checkCode(
      this.prisma,
      code,
      pricedLines(catalog, lines),
      {
        phone: null,
        now,
      },
    );
    if (!found.ok && found.reason === 'min_spend')
      throw refused('CODE_MIN_SPEND', 'The bag is worth too little for it.', {
        minSpend: money(found.minSpend),
      });
    // Like a bag that is worth too little: the code is right, so it is no guess.
    if (!found.ok && found.reason === 'no_match')
      throw refused('CODE_NO_MATCH', 'It is for nothing in this bag.');
    if (!found.ok) {
      for (const { key, max } of counters)
        if ((await this.redis.increment(key, CODES_WINDOW)) === max)
          await this.redis.client.pexpire(key, CODES_WINDOW);
      throw refused('CODE_INVALID', 'This code does not work.');
    }
    return this.change(catalog, owner, async (tx, id) => {
      await tx.cart.update({
        where: { id },
        data: { discountCode: found.discount.code },
      });
    });
  }

  async removeDiscount(owner: ShopOwner) {
    await this.prisma.cart.updateMany({
      where: owner,
      data: { discountCode: null },
    });
    return this.view(owner);
  }

  /**
   * After a sign-in: what the guest put in the bag joins the customer's own. The guest's bag is
   * empty afterwards, so asking twice changes nothing.
   */
  async merge({ user, sessionHash }: Shopper & { user: { id: string } }) {
    const owner = { userId: user.id };
    const catalog = await this.catalog.read();
    if (!sessionHash) return this.show(this.prisma, catalog, owner);
    return this.change(catalog, owner, async (tx, cartId) => {
      // Always the customer's bag first and then the guest's, so two merges can't block each other.
      const [guest] = await tx.$queryRaw<
        { id: string; discountCode: string | null }[]
      >`
        SELECT "id", "discountCode" FROM "Cart"
        WHERE "sessionHash" = ${sessionHash} FOR UPDATE`;
      if (!guest) return;
      if (guest.discountCode)
        await tx.cart.update({
          where: { id: cartId },
          data: { discountCode: guest.discountCode },
        });
      const own = await tx.cartLine.findMany({ where: { cartId } });
      const added = await tx.cartLine.findMany({
        where: { cartId: guest.id },
        ...inOrder,
      });
      for (const line of added) {
        const { qty, seenPrice } = line;
        const same = own.find((row) => sameSku(row, line));
        if (same)
          await tx.cartLine.update({
            where: { id: same.id },
            data: { qty: { increment: qty } },
          });
        else
          await tx.cartLine.create({
            data: { cartId, ...skuKey(line), qty, seenPrice },
          });
      }
      await tx.cart.delete({ where: { id: guest.id } });
    });
  }

  /** For checkout, inside its transaction. */
  async lines(
    tx: Tx,
    catalog: Catalog,
    owner: ShopOwner,
    now: Date,
  ): Promise<BagLine[]> {
    const lines = await tx.cartLine.findMany({
      where: { cart: owner },
      ...inOrder,
    });
    return bagLines(catalog, lines, now);
  }

  /** The code in the bag, for checkout, which checks whether it works. */
  async code(tx: Tx, owner: ShopOwner): Promise<string | null> {
    const cart = await tx.cart.findUnique({ where: owner });
    return cart?.discountCode ?? null;
  }

  /** What was just ordered leaves the bag, and so does its code; anything added since stays. */
  async removeOrdered(
    tx: Tx,
    owner: ShopOwner,
    ordered: SkuKey[],
  ): Promise<void> {
    await tx.cartLine.deleteMany({
      where: { cart: owner, OR: ordered.map(skuKey) },
    });
    await tx.cart.updateMany({ where: owner, data: { discountCode: null } });
  }

  /** Changes one bag at a time: the first statement locks its row, and makes it if it isn't there. */
  private change(
    catalog: Catalog,
    owner: ShopOwner,
    work: (tx: Tx, cartId: string) => Promise<void>,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const expiresAt = new Date(Date.now() + LIFETIME);
      // One statement (INSERT … ON CONFLICT DO UPDATE), so two first items at once make one bag.
      const { id } = await tx.cart.upsert({
        where: owner,
        create: { ...owner, expiresAt },
        update: { expiresAt },
        select: { id: true },
      });
      await work(tx, id);
      return this.show(tx, catalog, owner);
    });
  }

  private async show(db: Tx, catalog: Catalog, owner: ShopOwner) {
    const cart = await db.cart.findUnique({
      where: owner,
      include: { lines: inOrder },
    });
    const now = new Date();
    const lines = bagLines(catalog, cart?.lines ?? [], now);
    // Kept when it doesn't work at the moment: with one more item it may again.
    const found = cart?.discountCode
      ? await checkCode(db, cart.discountCode, pricedLines(catalog, lines), {
          phone: null,
          now,
        })
      : null;
    return toCartView(
      catalog,
      // The storefront's own empty bag has no id either.
      cart?.id ?? '',
      lines,
      found?.ok ? { code: found.discount.code, amount: found.amount } : null,
    );
  }
}

/** Hashed: no address among the keys. */
function codeCounters(owner: ShopOwner, ip: string | null) {
  const counter = (kind: keyof typeof WRONG_CODES, who: string) => ({
    key: `store:codes:${kind}:${createHash('sha256').update(who).digest('base64url')}`,
    max: WRONG_CODES[kind],
  });
  return [
    counter('bag', 'userId' in owner ? owner.userId : owner.sessionHash),
    ...(ip ? [counter('address', ip)] : []),
  ];
}

/** The SKU when the shop sells it, sold out or not. */
function buyable(catalog: Catalog, skuId: string) {
  const sku = catalog.skus.get(skuId);
  if (!sku || sku.product.status !== 'active')
    throw notFound('This item does not exist.');
  return { sku, offer: offerOf(catalog, sku, new Date()) };
}

function assertWithin(maxQty: number, qty: number): void {
  if (qty <= maxQty) return;
  throw maxQty === 0
    ? conflict('OUT_OF_STOCK', 'This item is sold out.')
    : conflict('QTY_LIMIT', 'There are not that many to buy.');
}

async function findLine(
  tx: Tx,
  catalog: Catalog,
  cartId: string,
  lineId: string,
): Promise<CartLine> {
  const sku = catalog.skus.get(lineId);
  const line =
    sku &&
    (await tx.cartLine.findUnique({
      where: { cartId_productId_colour_size: { cartId, ...keyOf(sku) } },
    }));
  if (!line) throw notFound('This line is not in the bag.');
  return line;
}
