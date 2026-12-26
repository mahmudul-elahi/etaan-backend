import { z } from 'zod';
import { addDays, startOfDhakaDay } from '../time/dhaka-day.js';
import { day } from './fields.js';

// Lists of the staff console: `{ items, page, pageSize, total }`, sorted by a name from the list.

/** An empty value in the address means the filter is off. */
export const optional = <S extends z.ZodType>(schema: S) =>
  z.preprocess(
    (value) => (value === '' ? undefined : value),
    schema.optional(),
  );

export const PAGE_SIZE = 50;

/** `?q=`: part of a name or a number. */
export const search = optional(z.string().trim().max(100));

export const paging = {
  page: optional(z.coerce.number().int().min(1).max(10_000)).default(1),
  pageSize: optional(
    z
      .enum(['25', '50', '100'])
      .transform(Number)
      .or(z.literal([25, 50, 100])),
  ).default(PAGE_SIZE),
};

type Sort<S extends string> = S | `-${S}`;

/** `?sort=name` or `-name` for descending; anything else is refused. */
export const sortBy = <S extends string>(...names: S[]) =>
  optional(
    z.enum([...names, ...names.map((name) => `-${name}` as const)] as [
      Sort<S>,
      ...Sort<S>[],
    ]),
  );

/** `?from=&to=`: Bangladesh days, both included. */
export const period = { from: optional(day), to: optional(day) };

export interface Page {
  page: number;
  pageSize: number;
}

/** Prisma's `skip` and `take`. */
export const rowsOf = ({ page, pageSize }: Page) => ({
  skip: (page - 1) * pageSize,
  take: pageSize,
});

export const listOf = <T>(
  items: T[],
  total: number,
  { page, pageSize }: Page,
) => ({ items, page, pageSize, total });

/** For short tables that are read whole. */
export const pageOfAll = <T>(all: T[], page: Page) => {
  const { skip, take } = rowsOf(page);
  return listOf(all.slice(skip, skip + take), all.length, page);
};

/** "-spent" → `{ field: 'spent', order: 'desc' }`. */
export const sortOf = <S extends string>(sort: Sort<S>) => ({
  field: sort.replace(/^-/, '') as S,
  order: sort.startsWith('-') ? ('desc' as const) : ('asc' as const),
});

/** Sorts rows by a value of each; those without one come last either way. */
export function sortRows<T, S extends string>(
  rows: T[],
  sort: Sort<S>,
  valueOf: Record<S, (row: T) => string | number | Date | null>,
): T[] {
  const { field, order } = sortOf(sort);
  const read = valueOf[field];
  const compare = (a: T, b: T) => {
    const [left, right] = [read(a), read(b)];
    if (left === null || right === null)
      return Number(left === null) - Number(right === null);
    const by =
      typeof left === 'string' && typeof right === 'string'
        ? left.localeCompare(right)
        : Number(left) - Number(right);
    return order === 'desc' ? -by : by;
  };
  return rows.toSorted(compare);
}

/** The moments of a period, for a column with a time. */
export const within = ({ from, to }: { from?: string; to?: string }) => ({
  gte: from && startOfDhakaDay(from),
  lt: to && startOfDhakaDay(addDays(to, 1)),
});

/** Whether a text holds what was looked for, in any case. */
export const holds = (needle: string | undefined, ...texts: string[]) =>
  !needle ||
  texts.some((text) =>
    text.toLocaleLowerCase().includes(needle.toLocaleLowerCase()),
  );
