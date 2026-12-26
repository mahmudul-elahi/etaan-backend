import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../../core/database/prisma.service.js';
import { version } from '../../core/store-api/fields.js';
import {
  listOf,
  optional,
  paging,
  rowsOf,
  search,
} from '../../core/store-api/list-query.js';
import {
  conflict,
  notFound,
  versionConflict,
} from '../../core/store-api/store-error.js';
import { DAY } from '../../core/time/dhaka-day.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { UnfinishedResult } from '../../generated/prisma/enums.js';
import { CatalogStore } from '../catalog/catalog.store.js';
import type { Catalog } from '../catalog/catalog.types.js';
import { money } from '../catalog/product-facts.js';
import { ShopSettingsService } from '../content/shop-settings.service.js';
import { notify } from '../notifications/notify.js';
import type { Address } from '../orders/address.js';
import { phoneDigits } from '../orders/admin-orders.service.js';
import { AuditService } from '../staff/audit.service.js';
import type { SignedInStaff } from '../staff/staff.guard.js';
import {
  addressIn,
  amountsOf,
  checkoutRows,
  shownLines,
  type CheckoutRules,
  type FullCheckout,
} from './checkout-view.js';

export const unfinishedListSchema = z.object({
  /** Part of a name or a phone number. */
  q: search,
  result: optional(z.enum(UnfinishedResult)),
  ...paging,
});
export const unfinishedResultSchema = z.object({
  result: z.enum(['no_answer', 'not_interested']),
  version,
});
export type UnfinishedList = z.output<typeof unfinishedListSchema>;
export type UnfinishedCall = z.output<typeof unfinishedResultSchema>;

/** Until then they may still be at it. */
const UNFINISHED_AFTER = DAY / 24;
/** These people ordered nothing: after this their details are deleted. */
export const UNFINISHED_KEPT = 7 * DAY;

/** People who left a phone number and then no order. */
const unfinished = (): Prisma.CheckoutWhereInput => ({
  status: 'open',
  phone: { not: null },
  holdStartedAt: {
    gt: new Date(Date.now() - UNFINISHED_KEPT),
    lte: new Date(Date.now() - UNFINISHED_AFTER),
  },
});

/** Checkouts nobody finished, so staff can call and help. */
@Injectable()
export class UnfinishedService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogStore,
    private readonly settings: ShopSettingsService,
    private readonly audit: AuditService,
  ) {}

  async list({ q, result, ...page }: UnfinishedList) {
    const digits = q && phoneDigits(q);
    const where: Prisma.CheckoutWhereInput = {
      ...unfinished(),
      result,
      ...(q && {
        OR: [
          {
            address: {
              path: ['name'],
              string_contains: q,
              mode: 'insensitive',
            },
          },
          ...(digits ? [{ phone: { contains: digits } }] : []),
        ],
      }),
    };
    const [checkouts, total, show] = await Promise.all([
      this.prisma.checkout.findMany({
        where,
        include: checkoutRows,
        orderBy: [{ holdStartedAt: 'desc' }, { id: 'desc' }],
        ...rowsOf(page),
      }),
      this.prisma.checkout.count({ where }),
      this.view(),
    ]);
    return listOf(checkouts.map(show), total, page);
  }

  async one(id: string) {
    const [checkout, show] = await Promise.all([
      this.prisma.checkout.findFirst({
        where: { id, ...unfinished() },
        include: checkoutRows,
      }),
      this.view(),
    ]);
    if (!checkout) throw checkoutNotFound();
    return show(checkout);
  }

  async setResult(
    id: string,
    { result, version }: UnfinishedCall,
    staff: SignedInStaff,
  ) {
    await this.prisma.$transaction(async (tx) => {
      const checkout = await tx.checkout.findFirst({
        where: { id, ...unfinished() },
      });
      if (!checkout) throw checkoutNotFound();
      if (checkout.version !== version) throw versionConflict('checkout');
      if (checkout.result === 'ordered')
        throw conflict('INVALID_TRANSITION', 'They have ordered meanwhile.');
      const { count } = await tx.checkout.updateMany({
        where: { id, version, status: 'open', result: { not: 'ordered' } },
        data: {
          result,
          resultBy: staff.staff.name,
          version: version + 1,
        },
      });
      if (count === 0) throw versionConflict('checkout');
      await this.audit.write(tx, staff, {
        action: 'updated',
        // Never who it was: they are deleted, and the log stays.
        entity: { type: 'checkout', id, label: 'Unfinished checkout' },
        changes: [{ field: 'result', before: checkout.result, after: result }],
      });
    });
    return this.one(id);
  }

  /** Rings the bell once for each that is an hour old. */
  async tellStaff(): Promise<void> {
    const rules = await this.rules();
    const waiting = await this.prisma.checkout.findMany({
      where: { ...unfinished(), result: 'open', notifiedAt: null },
      include: checkoutRows,
      orderBy: { holdStartedAt: 'asc' },
      take: 200,
    });
    for (const checkout of waiting)
      await this.prisma.$transaction(async (tx) => {
        const { count } = await tx.checkout.updateMany({
          where: { id: checkout.id, notifiedAt: null },
          data: { notifiedAt: new Date() },
        });
        if (count === 0) return;
        const taka = amountsOf(checkout, rules).total / 100;
        await notify(tx, {
          kind: 'unfinished',
          targetId: checkout.id,
          label: `৳${taka.toLocaleString('en-IN')}`,
        });
      });
  }

  private async rules(): Promise<CheckoutRules> {
    const [delivery, checkout] = await Promise.all([
      this.settings.get('delivery'),
      this.settings.get('checkout'),
    ]);
    return { delivery, checkout };
  }

  private async view() {
    const [catalog, rules] = await Promise.all([
      this.catalog.read(),
      this.rules(),
    ]);
    return (checkout: FullCheckout) => toUnfinished(catalog, checkout, rules);
  }
}

const checkoutNotFound = () => notFound('This checkout does not exist.');

const toUnfinished = (
  catalog: Catalog,
  checkout: FullCheckout,
  rules: CheckoutRules,
) => ({
  id: checkout.id,
  at: checkout.holdStartedAt.toISOString(),
  address: addressIn(checkout) ?? (checkout.address as unknown as Address),
  lines: shownLines(catalog, checkout),
  total: money(amountsOf(checkout, rules).total),
  result: checkout.result,
  by: checkout.resultBy,
  version: checkout.version,
});
