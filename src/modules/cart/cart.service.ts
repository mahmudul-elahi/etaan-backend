import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service.js';
import { conflict, notFound } from '../../core/store-api/store-error.js';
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
import type { ShopOwner, Shopper } from '../store-auth/shopper.guard.js';
import type { AddItem } from './cart.schemas.js';
import { bagLines, toCartView, type BagLine } from './cart-view.js';

type Tx = Prisma.TransactionClient;

const LIFETIME = 30 * DAY;
const MAX_LINES = 30;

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
      const [guest] = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "Cart" WHERE "sessionHash" = ${sessionHash} FOR UPDATE`;
      if (!guest) return;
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

  /** What was just ordered leaves the bag; anything added since stays. */
  async removeOrdered(
    tx: Tx,
    owner: ShopOwner,
    ordered: SkuKey[],
  ): Promise<void> {
    await tx.cartLine.deleteMany({
      where: { cart: owner, OR: ordered.map(skuKey) },
    });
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
    return toCartView(
      catalog,
      // The storefront's own empty bag has no id either.
      cart?.id ?? '',
      bagLines(catalog, cart?.lines ?? [], new Date()),
    );
  }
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
