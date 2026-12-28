import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service.js';
import { districtName } from '../../core/geo/districts.js';
import { badChoice } from '../../core/store-api/store-error.js';
import { addDays, daysBetween, dhakaDay } from '../../core/time/dhaka-day.js';
import { categoryLabel } from '../catalog-admin/admin-product-views.js';
import { CatalogStore } from '../catalog/catalog.store.js';
import type { CatalogProduct } from '../catalog/catalog.types.js';
import { isChoice, pathsOf } from '../catalog/category-tree.js';
import { skuId, stockLines } from '../catalog/product-facts.js';
import { colourOf } from '../catalog/shop-options.js';
import { sameSku } from '../catalog/sku.js';
import type { Period } from '../orders/order-stats.service.js';
import { AuditService } from '../staff/audit.service.js';
import { assertMay, may, type SignedInStaff } from '../staff/staff.guard.js';
import { optionsText } from '../stock/stock-moves.js';
import { ReportFigures, type SoldLine } from './report-figures.service.js';
import type { ReportKind, ReportQuery } from './report.schemas.js';

const MAX_ROWS = 1000;

/** `key` and `label`, and the figures of the kind. */
export interface Row {
  key: string;
  label: string;
  [figure: string]: string | number | null;
}
export interface Table {
  rows: Row[];
  /** Which fields are added up in `totals`. */
  figures: string[];
  /** Totals that aren't the sum of a field. */
  extra?: Record<string, number>;
}
type StockOf = Pick<ReportQuery, 'categoryId' | 'productId'>;

/** What customers paid for delivery: in the sales, but of no product. */
const DELIVERY = { key: 'delivery', label: 'Delivery fees' };

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly figures: ReportFigures,
    private readonly catalog: CatalogStore,
    private readonly audit: AuditService,
  ) {}

  async report(
    kind: ReportKind,
    { from, to, export: isExport, ...only }: ReportQuery,
    staff: SignedInStaff,
  ) {
    if (isExport) assertMay(staff, 'reports.export');
    if (kind.startsWith('profit-')) assertMay(staff, 'products.cost');
    const period = { from, to };
    const { rows, figures, extra } =
      kind === 'stock'
        ? await this.stock(period, only, may(staff, 'products.cost'))
        : await this.table(kind, period);
    if (isExport)
      await this.audit.write(this.prisma, staff, {
        action: 'exported',
        entity: { type: 'report', id: kind, label: `${kind}, ${from} – ${to}` },
      });
    return {
      from,
      to,
      rows: rows.slice(0, MAX_ROWS).map(rounded),
      // Of all rows, also those that are cut off.
      totals: {
        ...Object.fromEntries(
          figures.map((figure) => [
            figure,
            Math.round(
              rows.reduce((sum, row) => sum + Number(row[figure] ?? 0), 0),
            ),
          ]),
        ),
        ...extra,
      },
      truncated: rows.length > MAX_ROWS,
    };
  }

  private table(
    kind: Exclude<ReportKind, 'stock'>,
    period: Period,
  ): Promise<Table> {
    switch (kind) {
      case 'sales-by-day':
        return this.salesByDay(period);
      case 'sales-by-category':
        return this.salesByCategory(period);
      case 'sales-by-product':
        return this.salesByProduct(period);
      case 'sales-by-variant':
        return this.salesByVariant(period);
      case 'sales-by-district':
        return this.salesByDistrict(period);
      case 'couriers':
        return this.couriers(period);
      case 'profit-by-day':
        return this.profitByDay(period);
      case 'profit-by-product':
        return this.profitByProduct(period);
    }
  }

  private async salesByDay(period: Period): Promise<Table> {
    const [orders, items, refunds] = await Promise.all([
      this.figures.ordersByDay(period),
      this.figures.itemsByDay(period),
      this.figures.refundsByDay(period),
    ]);
    const [sold, pieces, sent] = [byDay(orders), byDay(items), byDay(refunds)];
    return {
      figures: ['orders', 'items', 'sales', 'discount', 'refunds'],
      rows: daysOf(period).map((day) => ({
        key: day,
        label: day,
        orders: sold.get(day)?.orders ?? 0,
        items: pieces.get(day)?.items ?? 0,
        sales: sold.get(day)?.sales ?? 0,
        discount: sold.get(day)?.discount ?? 0,
        refunds: sent.get(day)?.refunds ?? 0,
      })),
    };
  }

  private async profitByDay(period: Period): Promise<Table> {
    const [orders, items, refunds, returned, fees, expenses] =
      await Promise.all([
        this.figures.ordersByDay(period),
        this.figures.itemsByDay(period),
        this.figures.profitRefundsByDay(period),
        this.figures.returnedCost(period),
        this.figures.feesByDay(period),
        this.figures.expensesByDay(period),
      ]);
    const sold = byDay(orders);
    const pieces = byDay(items);
    const sent = byDay(refunds);
    const back = totalsBy(returned, ({ day }) => day);
    const charged = byDay(fees);
    const spent = byDay(expenses);
    return {
      figures: [
        'orders',
        'sales',
        'refunds',
        'cost',
        'returnedCost',
        'fees',
        'expenses',
        'profit',
      ],
      rows: daysOf(period).map((day) => {
        const sales = sold.get(day)?.sales ?? 0;
        const paidBack = sent.get(day)?.refunds ?? 0;
        const cost = pieces.get(day)?.cost ?? 0;
        const returnedCost = back.get(day) ?? 0;
        const courierFees = charged.get(day)?.fees ?? 0;
        const other = spent.get(day)?.expenses ?? 0;
        return {
          key: day,
          label: day,
          orders: sold.get(day)?.orders ?? 0,
          sales,
          refunds: paidBack,
          cost,
          returnedCost,
          fees: courierFees,
          expenses: other,
          profit: sales - paidBack - cost + returnedCost - courierFees - other,
        };
      }),
    };
  }

  /** By the category a product is in today. */
  private async salesByCategory(period: Period): Promise<Table> {
    const [lines, delivery, catalog] = await Promise.all([
      this.figures.soldLines(period),
      this.figures.deliveryFees(period),
      this.catalog.read(),
    ]);
    const pathOf = new Map(
      catalog.all.map(({ id, categoryPath }) => [id, categoryPath]),
    );
    const groups = grouped(lines, (line) => pathOf.get(line.productId) ?? '');
    return {
      figures: ['items', 'sales'],
      rows: bestFirst([
        ...[...groups].map(([path, group]) => ({
          key: path || 'none',
          label: path ? categoryLabel(catalog, path) : 'No longer in the shop',
          ...soldOf(group),
        })),
        ...deliveryRow(delivery),
      ]),
    };
  }

  private async salesByProduct(period: Period): Promise<Table> {
    const [lines, delivery] = await Promise.all([
      this.figures.soldLines(period),
      this.figures.deliveryFees(period),
    ]);
    const groups = grouped(lines, ({ productId }) => productId);
    return {
      figures: ['items', 'sales'],
      rows: bestFirst([
        ...[...groups].map(([key, group]) => ({
          key,
          label: group[0]?.name ?? key,
          ...soldOf(group),
        })),
        ...deliveryRow(delivery),
      ]),
    };
  }

  /** Also products that sold nothing in these days, but came back in them. */
  private async profitByProduct(period: Period): Promise<Table> {
    const [lines, delivery, refunded, returned] = await Promise.all([
      this.figures.soldLines(period),
      this.figures.deliveryFees(period),
      this.figures.profitRefundsByProduct(period),
      this.figures.returnedCost(period),
    ]);
    const groups = grouped(lines, ({ productId }) => productId);
    const sent = totalsBy(refunded, ({ productId }) => productId);
    const back = totalsBy(returned, ({ productId }) => productId);
    const names = new Map(
      [...returned, ...refunded, ...lines].map(({ productId, name }) => [
        productId,
        name,
      ]),
    );
    const rows = [...names].map(([key, label]) => {
      const group = groups.get(key) ?? [];
      const sold = soldOf(group);
      const cost = costOf(group);
      const refunds = sent.get(key) ?? 0;
      const returnedCost = back.get(key) ?? 0;
      return {
        key,
        label,
        ...sold,
        refunds,
        cost,
        returnedCost,
        profit: sold.sales - refunds - (cost ?? 0) + returnedCost,
      };
    });
    const ofDelivery = {
      refunds: 0,
      cost: 0,
      returnedCost: 0,
      profit: delivery,
    };
    return {
      figures: ['items', 'sales', 'refunds', 'cost', 'returnedCost', 'profit'],
      rows: bestFirst(
        [...rows, ...deliveryRow(delivery, ofDelivery)],
        'profit',
      ),
    };
  }

  private async salesByVariant(period: Period): Promise<Table> {
    const [lines, delivery] = await Promise.all([
      this.figures.soldLines(period),
      this.figures.deliveryFees(period),
    ]);
    return {
      figures: ['items', 'sales'],
      rows: bestFirst([
        ...lines.map((line) => ({
          key: skuId(line.productId, line.colour, line.size),
          label: `${line.name}, ${optionsText(line.colourName, line.size)}`,
          items: line.items,
          sales: line.sales,
          productId: line.productId,
          colour: line.colour,
          size: line.size,
        })),
        ...deliveryRow(delivery, { productId: '', colour: '', size: '' }),
      ]),
    };
  }

  /**
   * What is there now and how long it lasts if it goes on selling as in these days, soonest gone
   * first. The products of the stock page; archived ones aren't there. With a product, its colours
   * and sizes.
   */
  private async stock(
    period: Period,
    { categoryId, productId }: StockOf,
    withCost: boolean,
  ): Promise<Table> {
    const [catalog, lines] = await Promise.all([
      this.catalog.read(),
      this.figures.soldLines(period),
    ]);
    if (categoryId && !isChoice(catalog.categoryByPath.get(categoryId)))
      throw badChoice('categoryId');
    // Days that are still to come sold nothing yet.
    const today = dhakaDay(new Date());
    const last = period.to < today ? period.to : today;
    const days = Math.max(0, daysBetween(period.from, last));
    const figuresOf = (
      { cost }: CatalogProduct,
      left: { qty: number }[],
      sales: SoldLine[],
    ) => {
      const inStock = left.reduce((sum, { qty }) => sum + qty, 0);
      const sold = sales.reduce((sum, { items }) => sum + items, 0);
      return {
        inStock,
        ...(withCost && { value: cost === null ? null : inStock * cost }),
        sold,
        daysLeft: sold > 0 ? Math.floor((inStock * days) / sold) : null,
      };
    };

    const products = catalog.all.filter((product) =>
      productId
        ? product.id === productId
        : product.status !== 'archived' &&
          (!categoryId || pathsOf(catalog, product).includes(categoryId)),
    );
    if (productId && products.length === 0) throw badChoice('productId');
    const rows: Row[] = productId
      ? products.flatMap((product) =>
          stockLines(product).map((cell) => ({
            key: skuId(product.id, cell.colour, cell.size),
            label: `${product.name}, ${optionsText(colourOf(catalog.options, cell.colour).name, cell.size)}`,
            productId: product.id,
            colour: cell.colour,
            size: cell.size,
            ...figuresOf(
              product,
              [cell],
              lines.filter((line) => sameSku(line, { ...cell, productId })),
            ),
          })),
        )
      : withSales(products, lines).map(([product, sales]) => ({
          key: product.id,
          label: product.name,
          ...figuresOf(product, stockLines(product), sales),
        }));
    const daysLeftOf = ({ daysLeft }: Row) =>
      daysLeft === null ? Infinity : Number(daysLeft);
    return {
      figures: ['inStock', ...(withCost ? ['value'] : []), 'sold'],
      rows: productId
        ? rows
        : rows.toSorted((a, b) =>
            daysLeftOf(a) === daysLeftOf(b)
              ? a.label.localeCompare(b.label)
              : daysLeftOf(a) - daysLeftOf(b),
          ),
      ...(withCost && {
        extra: {
          unknownCost: products.filter(({ cost }) => cost === null).length,
        },
      }),
    };
  }

  private async salesByDistrict(period: Period): Promise<Table> {
    const districts = await this.figures.byDistrict(period);
    return {
      figures: ['orders', 'sales', 'failed', 'returned'],
      rows: bestFirst(
        districts.map(({ district, ...figures }) => ({
          key: district,
          label: districtName(district),
          ...figures,
        })),
      ),
    };
  }

  private async couriers(period: Period): Promise<Table> {
    const couriers = await this.figures.byCourier(period);
    return {
      figures: [
        'parcels',
        'delivered',
        'failed',
        'due',
        'collected',
        'settled',
      ],
      rows: bestFirst(
        couriers.map(({ courier, name, ...figures }) => ({
          key: courier,
          label: name,
          ...figures,
        })),
        'parcels',
      ),
    };
  }
}

const daysOf = ({ from, to }: Period) =>
  Array.from({ length: daysBetween(from, to) }, (_, day) => addDays(from, day));

const byDay = <T extends { day: string }>(rows: T[]) =>
  new Map(rows.map((row) => [row.day, row]));

function grouped(lines: SoldLine[], keyOf: (line: SoldLine) => string) {
  const groups = new Map<string, SoldLine[]>();
  for (const line of lines) {
    const key = keyOf(line);
    groups.set(key, [...(groups.get(key) ?? []), line]);
  }
  return groups;
}

/** Each of these products with what was sold of it. */
function withSales(products: CatalogProduct[], lines: SoldLine[]) {
  const sales = grouped(lines, ({ productId }) => productId);
  return products.map(
    (product) => [product, sales.get(product.id) ?? []] as const,
  );
}

/** The sum of the amounts of each key. */
function totalsBy<T extends { amount: number }>(
  rows: T[],
  keyOf: (row: T) => string,
) {
  const totals = new Map<string, number>();
  for (const row of rows)
    totals.set(keyOf(row), (totals.get(keyOf(row)) ?? 0) + row.amount);
  return totals;
}

/** Null when the shop doesn't know what any of them cost. */
function costOf(lines: SoldLine[]): number | null {
  const known = lines.flatMap(({ cost }) => cost ?? []);
  if (lines.length > 0 && known.length === 0) return null;
  return known.reduce((sum, each) => sum + each, 0);
}

const soldOf = (lines: SoldLine[]) => ({
  items: lines.reduce((sum, { items }) => sum + items, 0),
  sales: lines.reduce((sum, { sales }) => sum + sales, 0),
});

/** So that the total is the dashboard's: there an order counts with its delivery. */
const deliveryRow = (sales: number, extra: Partial<Row> = {}): Row[] =>
  sales > 0 ? [{ ...DELIVERY, items: 0, sales, ...extra } as Row] : [];

const bestFirst = (rows: Row[], figure = 'sales') =>
  rows.toSorted(
    (a, b) =>
      Number(b[figure] ?? 0) - Number(a[figure] ?? 0) ||
      a.key.localeCompare(b.key),
  );

/** Whole poisha. */
const rounded = (row: Row): Row =>
  Object.fromEntries(
    Object.entries(row).map(([name, value]) => [
      name,
      typeof value === 'number' ? Math.round(value) : value,
    ]),
  ) as Row;
