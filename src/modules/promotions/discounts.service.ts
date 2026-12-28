import { Injectable } from '@nestjs/common';
import { oneAtATime } from '../../core/database/one-at-a-time.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { holds, pageOfAll, sortRows } from '../../core/store-api/list-query.js';
import { newId } from '../../core/store-api/new-id.js';
import {
  badChoice,
  conflict,
  notFound,
  versionConflict,
} from '../../core/store-api/store-error.js';
import type { Discount, Prisma } from '../../generated/prisma/client.js';
import { isChoice } from '../catalog/category-tree.js';
import { money } from '../catalog/product-facts.js';
import {
  bannerColumn,
  codeBannerSchema,
  mediaIdsOf,
  picturesOf,
  shownBanner,
  usePictures,
} from '../content/pictures.js';
import { ItemKinds } from '../items/item-kinds.js';
import { recordMediaUse } from '../media/media-use.js';
import {
  AuditService,
  changedFields,
  type Actor,
} from '../staff/audit.service.js';
import { takaText } from '../staff/audit-text.js';
import { countUses, discountStatus, scopeRows } from './discount-rules.js';
import {
  CODE_MAX,
  type DiscountCreate,
  type DiscountList,
  type DiscountUpdate,
  type Scope,
} from './promotion.schemas.js';

type Tx = Prisma.TransactionClient;

/** A code with the names of what it is for. */
const fullCode = {
  products: {
    where: { product: { deletedAt: null } },
    select: { productId: true, product: { select: { name: true } } },
    orderBy: { product: { seq: 'asc' } },
  },
  categories: {
    select: { categoryPath: true },
    orderBy: [{ category: { position: 'asc' } }, { categoryPath: 'asc' }],
  },
} satisfies Prisma.DiscountInclude;
type FullCode = Prisma.DiscountGetPayload<{ include: typeof fullCode }>;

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
  'scope',
  'banner',
] as const;

const bannerOf = ({ banner }: Pick<Discount, 'banner'>) =>
  shownBanner(codeBannerSchema, banner);

const scopeOf = ({ scope: type, products, categories }: FullCode) => {
  switch (type) {
    case 'all':
      return { type, ids: [] };
    case 'products':
      return {
        type,
        ids: products.map(({ productId }) => productId),
        products: products.map(({ productId, product }) => ({
          productId,
          name: product.name,
        })),
      };
    case 'categories':
      return { type, ids: categories.map(({ categoryPath }) => categoryPath) };
  }
};

/** The number alone doesn't say what it is: percent or an amount. */
const valueText = ({ kind, value }: Discount) => {
  if (kind === 'percent') return `${value}%`;
  return kind === 'amount' ? takaText(value) : null;
};

const auditView = (discount: FullCode) => {
  const { type, ids, products } = scopeOf(discount);
  const banner = bannerOf(discount);
  return {
    ...discount,
    value: valueText(discount),
    startsAt: discount.startsAt.toISOString(),
    endsAt: discount.endsAt?.toISOString() ?? null,
    scope: [type, ...(products?.map(({ name }) => name) ?? ids)],
    banner: banner && [
      banner.href,
      ...picturesOf(banner).map(({ src }) => src),
    ],
  };
};

const asEntity = ({ id, code }: Discount) => ({
  type: 'discount',
  id,
  label: code,
});

const toAnswer = (discount: FullCode, { used, given }: Use, now: Date) => ({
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
  scope: scopeOf(discount),
  banner: bannerOf(discount),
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
      copy: async (
        tx,
        { id: sourceId, createdAt: _at, version: _v, ...source },
      ) => {
        const { products, categories } = await tx.discount.findUniqueOrThrow({
          where: { id: sourceId },
          include: scopeRows,
        });
        const banner = bannerOf(source);
        const copy = await tx.discount.create({
          data: {
            ...source,
            id: newId('dsc'),
            code: await freeCopyCode(tx, source.code),
            active: false,
            banner: bannerColumn(banner),
            products: { create: products },
            categories: { create: categories },
          },
        });
        await recordPictures(tx, copy.id, banner);
        return copy;
      },
      onPurge: (tx, { id }) => recordPictures(tx, id, null),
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
        include: fullCode,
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

  async create({ scope, banner, ...input }: DiscountCreate, actor: Actor) {
    const { id } = await this.prisma.$transaction(async (tx) => {
      await oneAtATime(tx, 'discounts');
      if (await isTaken(tx, input.code)) throw codeTaken();
      assertFits(input.kind, scope.type);
      const chosen = await chosenIn(tx, scope);
      await usePictures(tx, picturesOf(banner), 'banner');
      const created = await tx.discount.create({
        data: {
          id: newId('dsc'),
          ...input,
          scope: scope.type,
          banner: bannerColumn(banner),
          products: { create: chosen.products },
          categories: { create: chosen.categories },
        },
      });
      await recordPictures(tx, created.id, banner);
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
    { version, scope, banner, ...input }: DiscountUpdate,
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
      assertFits(input.kind, scope?.type ?? before.scope);
      const chosen = scope && (await chosenIn(tx, scope));
      await usePictures(tx, picturesOf(banner), 'banner');
      // A product in the bin isn't shown to staff: it stays, for when it comes back.
      if (chosen)
        await tx.discountProduct.deleteMany({
          where: {
            discountId: id,
            ...(scope.type === 'products' && { product: { deletedAt: null } }),
          },
        });
      const after = await tx.discount.update({
        where: { id },
        data: {
          ...input,
          version: { increment: 1 },
          banner: bannerColumn(banner),
          ...(chosen && {
            scope: scope.type,
            products: { create: chosen.products },
            categories: { deleteMany: {}, create: chosen.categories },
          }),
        },
        include: fullCode,
      });
      if (banner !== undefined) await recordPictures(tx, id, banner);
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

/** Free delivery is for an order, not for items. */
function assertFits(kind: Discount['kind'], scope: Discount['scope']): void {
  if (kind === 'free_delivery' && scope !== 'all') throw badChoice('scope');
}

/** The rows of what staff chose. Products and categories the shop has: nothing else is saved. */
async function chosenIn(tx: Tx, { type, ids }: Scope) {
  const products =
    type === 'products'
      ? await tx.product.findMany({
          where: { id: { in: ids }, deletedAt: null },
          select: { id: true },
        })
      : [];
  const categories =
    type === 'categories'
      ? await tx.category.findMany({ where: { path: { in: ids } } })
      : [];
  if (
    products.length + categories.length !== ids.length ||
    !categories.every(isChoice)
  )
    throw badChoice('scope');
  return {
    products: products.map(({ id }) => ({ productId: id })),
    categories: categories.map(({ path }) => ({ categoryPath: path })),
  };
}

/** So nobody deletes them from the photo library while the code has them. */
const recordPictures = (
  tx: Tx,
  id: string,
  banner: Parameters<typeof picturesOf>[0],
) =>
  recordMediaUse(
    tx,
    { entityType: 'discount', entityId: id, field: 'banner' },
    mediaIdsOf(picturesOf(banner)),
  );

async function load(db: Tx, id: string): Promise<FullCode> {
  const discount = await db.discount.findUnique({
    where: { id },
    include: fullCode,
  });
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
