import type { Prisma } from '../../generated/prisma/client.js';

type Tx = Prisma.TransactionClient;

/** An entry of one of the shop's lists, whichever table it is in. */
export interface ListItem {
  id: string;
  name: string;
  hidden: boolean;
  swatch?: string;
  sizes?: string[];
}

export interface ListTable {
  /** What an entry has beside its name. */
  extra?: 'swatch' | 'sizes';
  /** Products are made of it: every server has to read it again. */
  inCatalogue: boolean;
  read(tx: Tx): Promise<ListItem[]>;
  write(tx: Tx, item: ListItem, position: number): Promise<unknown>;
  remove(tx: Tx, ids: string[]): Promise<unknown>;
  /** How many things have it, those in the bin too: they can come back. */
  uses(tx: Tx): Promise<Map<string, number>>;
}

const order = { orderBy: { position: 'asc' } } as const;

const tally = (rows: { key: string | null; count: number }[]) => {
  const totals = new Map<string, number>();
  for (const { key, count } of rows)
    if (key !== null) totals.set(key, (totals.get(key) ?? 0) + count);
  return totals;
};

type Coded = 'colour' | 'fit' | 'season' | 'productType';
const COLUMN = {
  colour: 'colours',
  fit: 'fit',
  season: 'season',
  productType: 'productType',
} as const;

/** The lists products are made of have a table each, with a code. */
function coded(name: Coded): ListTable {
  // The four tables differ in columns this doesn't touch.
  const table = (tx: Tx) => tx[name] as Tx['fit'];
  return {
    ...(name === 'colour' && { extra: 'swatch' }),
    inCatalogue: true,
    read: async (tx) => {
      const rows = await table(tx).findMany(order);
      return rows.map(({ code, name: label, hidden, ...rest }) => ({
        id: code,
        name: label,
        hidden,
        ...('swatch' in rest && { swatch: String(rest.swatch) }),
      }));
    },
    write: (tx, { id, name: label, hidden, swatch }, position) => {
      const data = {
        name: label,
        hidden,
        position,
        ...(name === 'colour' && { swatch }),
      };
      return table(tx).upsert({
        where: { code: id },
        create: { code: id, ...data },
        update: data,
      });
    },
    remove: (tx, ids) => table(tx).deleteMany({ where: { code: { in: ids } } }),
    uses: async (tx) => {
      const products = await tx.product.findMany({
        select: { colours: true, fit: true, season: true, productType: true },
      });
      return tally(
        products
          .flatMap((product) => product[COLUMN[name]])
          .map((key) => ({ key, count: 1 })),
      );
    },
  };
}

const sizeSets: ListTable = {
  extra: 'sizes',
  inCatalogue: true,
  read: (tx) =>
    tx.sizeSet.findMany({
      ...order,
      select: { id: true, name: true, hidden: true, sizes: true },
    }),
  write: (tx, { id, name, hidden, sizes = [] }, position) => {
    const data = { name, hidden, sizes, position };
    return tx.sizeSet.upsert({
      where: { id },
      create: { id, ...data },
      update: data,
    });
  },
  remove: async (tx, ids) => {
    // Its usual guide stays, as one staff can give to a category.
    await tx.sizeGuide.updateMany({
      where: { sizeSetId: { in: ids } },
      data: { sizeSetId: null },
    });
    await tx.sizeSet.deleteMany({ where: { id: { in: ids } } });
  },
  uses: async (tx) => {
    const products = await tx.product.groupBy({
      by: ['sizeSet'],
      _count: { _all: true },
    });
    const categories = await tx.category.findMany({
      select: { sizeSet: true, ageSizeSet: true },
    });
    return tally([
      ...products.map(({ sizeSet, _count }) => ({
        key: sizeSet,
        count: _count._all,
      })),
      ...categories
        .flatMap(({ sizeSet, ageSizeSet }) => [sizeSet, ageSizeSet])
        .map((key) => ({ key, count: 1 })),
    ]);
  },
};

type Counted = { key: string; count: number }[];

/** The lists that aren't about products share a table. */
function entries(
  kind: string,
  countUses: (tx: Tx) => Promise<Counted>,
): ListTable {
  return {
    inCatalogue: false,
    read: (tx) =>
      tx.listEntry.findMany({
        where: { kind },
        ...order,
        select: { id: true, name: true, hidden: true },
      }),
    write: (tx, { id, name, hidden }, position) => {
      const data = { name, hidden, position };
      return tx.listEntry.upsert({
        where: { kind_id: { kind, id } },
        create: { kind, id, ...data },
        update: data,
      });
    },
    remove: (tx, ids) =>
      tx.listEntry.deleteMany({ where: { kind, id: { in: ids } } }),
    uses: async (tx) => tally(await countUses(tx)),
  };
}

export const LISTS = {
  colours: coded('colour'),
  'size-sets': sizeSets,
  'product-types': coded('productType'),
  fits: coded('fit'),
  seasons: coded('season'),
  'order-tags': entries(
    'order-tags',
    (tx) => tx.$queryRaw<Counted>`
      SELECT tag AS "key", COUNT(*)::int AS "count"
      FROM "Order", unnest("tags") AS tag GROUP BY tag`,
  ),
  'expense-kinds': entries(
    'expense-kinds',
    (tx) => tx.$queryRaw<Counted>`
      SELECT "category" AS "key", COUNT(*)::int AS "count" FROM (
        SELECT "category" FROM "Expense"
        UNION ALL SELECT "category" FROM "RepeatingExpense"
      ) AS used GROUP BY "category"`,
  ),
  'return-reasons': entries(
    'return-reasons',
    (tx) => tx.$queryRaw<Counted>`
      SELECT "reason" AS "key", COUNT(*)::int AS "count"
      FROM "ReturnLine" GROUP BY "reason"`,
  ),
} as const satisfies Record<string, ListTable>;
export type ListKind = keyof typeof LISTS;
export const LIST_KINDS = Object.keys(LISTS) as ListKind[];

/** Whether something new may have this entry of a list; `kept` is what it has already. */
export async function isListChoice(
  tx: Tx,
  kind: 'order-tags' | 'expense-kinds' | 'return-reasons',
  id: string,
  kept?: string,
): Promise<boolean> {
  if (id === kept) return true;
  const entry = await tx.listEntry.findUnique({
    where: { kind_id: { kind, id } },
  });
  return entry !== null && !entry.hidden;
}
