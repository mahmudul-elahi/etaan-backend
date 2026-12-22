import type { toExportRow } from './admin-product-views.js';

type Row = ReturnType<typeof toExportRow>;

/** Tells Excel that the text is UTF-8. */
const BOM = '\uFEFF';

const taka = (poisha: number) => String(poisha / 100);

const COLUMNS: [string, (row: Row) => string | number][] = [
  ['id', (row) => row.id],
  ['slug', (row) => row.slug],
  ['name', (row) => row.name],
  ['status', (row) => row.status],
  ['category', (row) => row.category.id],
  ['type', (row) => row.type],
  ['fit', (row) => row.fit],
  ['season', (row) => row.season],
  ['price_taka', (row) => taka(row.price.amount)],
  [
    'compare_at_taka',
    (row) => (row.compareAtPrice ? taka(row.compareAtPrice.amount) : ''),
  ],
  ['colours', (row) => row.colours.join('|')],
  ['sizes', (row) => row.sizes.join('|')],
  ['stock', (row) => row.stock],
  ['updated_at', (row) => row.updatedAt],
];

/** A text that a spreadsheet would run as a formula gets an apostrophe in front. */
function cell(value: string | number): string {
  const text = String(value);
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\r\n]|^\s|\s$/.test(safe)
    ? `"${safe.replaceAll('"', '""')}"`
    : safe;
}

/** The export as a spreadsheet file: prices in Taka, lists joined with "|". */
export const productsCsv = (rows: Row[]): string =>
  BOM +
  [
    COLUMNS.map(([name]) => name),
    ...rows.map((row) => COLUMNS.map(([, read]) => cell(read(row)))),
  ]
    .map((cells) => cells.join(','))
    .join('\r\n');
