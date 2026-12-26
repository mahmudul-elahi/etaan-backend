import { Injectable } from '@nestjs/common';
import { oneAtATime } from '../../core/database/one-at-a-time.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { holds, pageOfAll, sortRows } from '../../core/store-api/list-query.js';
import { newId } from '../../core/store-api/new-id.js';
import {
  conflict,
  notFound,
  versionConflict,
} from '../../core/store-api/store-error.js';
import type { Discount, Prisma } from '../../generated/prisma/client.js';
import { money } from '../catalog/product-facts.js';
import { ItemKinds } from '../items/item-kinds.js';
import {
  AuditService,
  changedFields,
  type Actor,
} from '../staff/audit.service.js';
import { countUses, discountStatus } from './discount-rules.js';
import {
  CODE_MAX,
  type DiscountCreate,
  type DiscountList,
  type DiscountUpdate,
} from './promotion.schemas.js';

type Tx = Prisma.TransactionClient;

/** Orders that use a code, without the cancelled ones: those gave their use back. */
interface Use {
  used: number;
  given: number;
}
const UNUSED: Use = { used: 0, given: 0 };

const AUDITED = [
  'code',
  'kind',
  'value',
  'maxDiscount',
  'minSpend',
  'startsAt',
  'endsAt',
  'usageLimit',
  'perPhoneLimit',
  'excludeSaleItems',
  'active',
] as const;

const auditView = (discount: Discount) => ({
  ...discount,
  startsAt: discount.startsAt.toISOString(),
  endsAt: discount.endsAt?.toISOString() ?? null,
});

const asEntity = ({ id, code }: Discount) => ({
  type: 'discount',
  id,
  label: code,
});

const toAnswer = (discount: Discount, { used, given }: Use, now: Date) => ({
  id: discount.id,
  version: discount.version,
  status: discountStatus(discount, now),
  code: discount.code,
  kind: discount.kind,
  value: discount.value,
  maxDiscount: discount.maxDiscount,
  minSpend: discount.minSpend,
  startsAt: discount.startsAt.toISOString(),
  endsAt: discount.endsAt?.toISOString() ?? null,
  usageLimit: discount.usageLimit,
  perPhoneLimit: discount.perPhoneLimit,
  excludeSaleItems: discount.excludeSaleItems,
  active: discount.active,
  used,
  givenAway: money(given),
});

const codeTaken = () =>
  conflict('CODE_TAKEN', 'Another discount already has this code.');

/** Discount codes as staff make them. What they take off is in discount-rules.ts. */
@Injectable()
export class DiscountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    kinds: ItemKinds,
  ) {
    kinds.register<Discount>({
      kind: 'discounts',
      area: 'promotions',
      entityType: 'discount',
      table: (tx) => tx.discount,
      nameOf: ({ code }) => code,
      activeAs: (active) => ({ active }),
      copy: async (tx, { id: _id, createdAt: _at, version: _v, ...source }) => {
        const code = await freeCopyCode(tx, source.code);
        return tx.discount.create({
          data: { ...source, id: newId('dsc'), code, active: false },
        });
      },
      assertDeletable: async (tx, { id }) => {
        if ((await countUses(tx, id)) > 0) throw alreadyUsed();
      },
      assertRestorable: async (tx, { code }) => {
        if (await isTaken(tx, code))
          throw conflict('NAME_TAKEN', 'Another discount has this code now.');
      },
    });
  }

  async list({ q, status, sort, ...page }: DiscountList) {
    const now = new Date();
    const [discounts, uses] = await Promise.all([
      this.prisma.discount.findMany({
        where: { deletedAt: null },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      this.uses(),
    ]);
    const rows = discounts
      .map((discount) => ({ discount, ...(uses.get(discount.id) ?? UNUSED) }))
      .filter(
        ({ discount }) =>
          holds(q, discount.code) &&
          (!status || discountStatus(discount, now) === status),
      );
    const sorted = sort
      ? sortRows(rows, sort, {
          code: ({ discount }) => discount.code,
          used: ({ used }) => used,
          given: ({ given }) => given,
          ends: ({ discount }) => discount.endsAt,
        })
      : rows;
    const { items, ...rest } = pageOfAll(sorted, page);
    return {
      items: items.map((row) => toAnswer(row.discount, row, now)),
      ...rest,
    };
  }

  async one(id: string) {
    const discount = await load(this.prisma, id);
    const uses = await this.uses(id);
    return toAnswer(discount, uses.get(id) ?? UNUSED, new Date());
  }

  async create(input: DiscountCreate, actor: Actor) {
    const { id } = await this.prisma.$transaction(async (tx) => {
      await oneAtATime(tx, 'discounts');
      if (await isTaken(tx, input.code)) throw codeTaken();
      const created = await tx.discount.create({
        data: { id: newId('dsc'), ...input },
      });
      await this.audit.write(tx, actor, {
        action: 'created',
        entity: asEntity(created),
      });
      return created;
    });
    return this.one(id);
  }

  /** Whoever used the code was promised what it says: that part stays as it is. */
  async update(
    id: string,
    { version, ...input }: DiscountUpdate,
    actor: Actor,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await oneAtATime(tx, 'discounts');
      const before = await load(tx, id);
      if (before.version !== version) throw versionConflict('discount');
      const promise = ['code', 'kind', 'value'] as const;
      if (
        promise.some((field) => before[field] !== input[field]) &&
        (await countUses(tx, id)) > 0
      )
        throw conflict(
          'CODE_LOCKED',
          'A used code keeps its name, kind and value.',
        );
      if (await isTaken(tx, input.code, id)) throw codeTaken();
      const after = await tx.discount.update({
        where: { id },
        data: { ...input, version: { increment: 1 } },
      });
      await this.audit.write(tx, actor, {
        action: 'updated',
        entity: asEntity(after),
        changes: changedFields(AUDITED, auditView(before), auditView(after)),
      });
    });
    return this.one(id);
  }

  async remove(id: string, actor: Actor): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await oneAtATime(tx, 'discounts');
      const discount = await load(tx, id);
      if ((await countUses(tx, id)) > 0) throw alreadyUsed();
      await tx.discount.update({
        where: { id },
        data: { deletedAt: new Date(), deletedBy: actor.staff.name },
      });
      await this.audit.write(tx, actor, {
        action: 'deleted',
        entity: asEntity(discount),
      });
    });
  }

  private async uses(id?: string): Promise<Map<string, Use>> {
    const groups = await this.prisma.order.groupBy({
      by: ['discountId'],
      where: {
        discountId: id ?? { not: null },
        status: { not: 'cancelled' },
      },
      _count: { _all: true },
      _sum: { discount: true, deliverySaved: true },
    });
    return new Map(
      groups.map(({ discountId, _count, _sum }) => [
        discountId ?? '',
        {
          used: _count._all,
          given: (_sum.discount ?? 0) + (_sum.deliverySaved ?? 0),
        },
      ]),
    );
  }
}

const alreadyUsed = () =>
  conflict('ALREADY_USED', 'A used code can only be switched off.');

async function load(db: Tx, id: string): Promise<Discount> {
  const discount = await db.discount.findUnique({ where: { id } });
  if (!discount || discount.deletedAt)
    throw notFound('This discount does not exist.');
  return discount;
}

const isTaken = async (tx: Tx, code: string, selfId?: string) =>
  (await tx.discount.count({
    where: { code, deletedAt: null, ...(selfId && { id: { not: selfId } }) },
  })) > 0;

/** "EID25COPY", then "EID25COPY2"…, as long as a code may be. */
async function freeCopyCode(tx: Tx, source: string): Promise<string> {
  const code = source.replace(/COPY\d*$/, '');
  for (let n = 1; ; n += 1) {
    const ending = `COPY${n === 1 ? '' : n}`;
    const candidate = `${code.slice(0, CODE_MAX - ending.length)}${ending}`;
    if (!(await isTaken(tx, candidate))) return candidate;
  }
}
