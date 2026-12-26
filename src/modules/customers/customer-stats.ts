import { Prisma } from '../../generated/prisma/client.js';
import { phoneDigits } from '../orders/admin-orders.service.js';
import type { CustomerFilters, Group } from './customer.schemas.js';

/** A customer with what their orders add up to. */
export interface CustomerStats {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  tags: string[];
  blocked: boolean;
  orders: number;
  /** Poisha: delivered orders, less the refunds paid. */
  spent: number;
  /** Parcels that came back. */
  refused: number;
  firstOrderAt: Date | null;
  lastOrderAt: Date | null;
  group: Group;
}

const RISKY = 2;
const BEST_SHARE = 0.1;
const BEST_ORDERS = 3;

/**
 * Every customer with their figures and their group: the first that fits of risky, best, new and
 * regular. `best` compares with everybody, so nothing may be filtered before it.
 */
const EVERYBODY = Prisma.sql`
  SELECT s.*,
    CASE
      WHEN s."blocked" OR s."refused" >= ${RISKY} THEN 'risky'
      WHEN s."orders" >= ${BEST_ORDERS} AND s."spent" > 0
        AND percent_rank() OVER (ORDER BY s."spent" DESC) <= ${BEST_SHARE} THEN 'best'
      WHEN s."orders" <= 1 THEN 'new'
      ELSE 'regular'
    END AS "group"
  FROM (
    SELECT c."id", c."name", c."phone", c."email", c."tags", c."blocked",
      COUNT(o."id")::int AS "orders",
      COALESCE(SUM(CASE WHEN o."status" = 'delivered' THEN o."total" ELSE 0 END)
        - SUM(CASE WHEN o."status" = 'delivered' THEN o."refunded" ELSE 0 END), 0)::float8 AS "spent",
      COUNT(o."id") FILTER (WHERE o."status" = 'returned')::int AS "refused",
      MIN(o."placedAt") AS "firstOrderAt",
      MAX(o."placedAt") AS "lastOrderAt"
    FROM "Customer" c LEFT JOIN "Order" o ON o."customerId" = c."id"
    GROUP BY c."id"
  ) s`;

/** The text looked for, so that "%" and "_" mean themselves. */
const like = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;

function whereOf({ q, status, group, tag }: Partial<CustomerFilters>) {
  const conditions = [Prisma.sql`TRUE`];
  if (q) {
    const digits = phoneDigits(q);
    const byPhone = digits
      ? Prisma.sql`OR EXISTS (SELECT 1 FROM "CustomerPhone" p
          WHERE p."customerId" = e."id" AND p."phone" LIKE ${like(digits)})`
      : Prisma.empty;
    conditions.push(Prisma.sql`(e."name" ILIKE ${like(q)} ${byPhone})`);
  }
  if (status === 'blocked') conditions.push(Prisma.sql`e."blocked"`);
  if (status === 'refused') conditions.push(Prisma.sql`e."refused" > 0`);
  if (group) conditions.push(Prisma.sql`e."group" = ${group}`);
  if (tag)
    conditions.push(Prisma.sql`EXISTS (
      SELECT 1 FROM unnest(e."tags") AS t WHERE lower(t) = lower(${tag}))`);
  return Prisma.join(conditions, ' AND ');
}

const COLUMNS = {
  lastOrder: Prisma.sql`e."lastOrderAt"`,
  orders: Prisma.sql`e."orders"`,
  spent: Prisma.sql`e."spent"`,
};
function orderOf(sort: CustomerFilters['sort']) {
  const column = COLUMNS[sort.replace('-', '') as keyof typeof COLUMNS];
  const direction = sort.startsWith('-') ? Prisma.sql`DESC` : Prisma.sql`ASC`;
  return Prisma.sql`${column} ${direction} NULLS LAST, e."id"`;
}

export const findCustomers = (
  db: Prisma.TransactionClient,
  { sort, ...filters }: CustomerFilters,
  { skip, take }: { skip: number; take: number | null },
) =>
  db.$queryRaw<CustomerStats[]>`
    SELECT * FROM (${EVERYBODY}) e WHERE ${whereOf(filters)}
    ORDER BY ${orderOf(sort)} LIMIT ${take} OFFSET ${skip}`;

export async function countCustomers(
  db: Prisma.TransactionClient,
  filters: CustomerFilters,
): Promise<number> {
  const [row] = await db.$queryRaw<{ count: number }[]>`
    SELECT COUNT(*)::int AS "count" FROM (${EVERYBODY}) e WHERE ${whereOf(filters)}`;
  return row?.count ?? 0;
}

export async function statsOf(
  db: Prisma.TransactionClient,
  id: string,
): Promise<CustomerStats | null> {
  const [row] = await db.$queryRaw<CustomerStats[]>`
    SELECT * FROM (${EVERYBODY}) e WHERE e."id" = ${id}`;
  return row ?? null;
}
