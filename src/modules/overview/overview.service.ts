import { Injectable } from '@nestjs/common';
import { env } from '../../core/config/env.validation.js';
import { addDays } from '../../core/time/dhaka-day.js';
import { CatalogStore } from '../catalog/catalog.store.js';
import type { Catalog } from '../catalog/catalog.types.js';
import { stockLines } from '../catalog/product-facts.js';
import { AdminOrdersService } from '../orders/admin-orders.service.js';
import {
  OrderStatsService,
  type Period,
} from '../orders/order-stats.service.js';
import { ReportFigures } from '../reports/report-figures.service.js';
import { AuditService } from '../staff/audit.service.js';
import { may, type SignedInStaff } from '../staff/staff.guard.js';
import { overviewPeriod, type OverviewQuery } from './overview-period.js';

const LIST_SIZE = 5;

/** The console's first page: how the shop did in a period, against the one just before. */
@Injectable()
export class OverviewService {
  constructor(
    private readonly catalog: CatalogStore,
    private readonly stats: OrderStatsService,
    private readonly figures: ReportFigures,
    private readonly orders: AdminOrdersService,
    private readonly audit: AuditService,
  ) {}

  async overview(query: OverviewQuery, staff: SignedInStaff) {
    const { from, to, days } = overviewPeriod(query, new Date());
    const period = { from, to };
    const before = { from: addDays(from, -days), to: addDays(to, -days) };
    // Recent orders name customers.
    const mayRead = may(staff, 'orders.view');
    const newFigures = env().OVERVIEW_NEW_FIGURES;
    const mayCost = newFigures && may(staff, 'products.cost');
    const [now, then, sales, salesBefore, topProducts, recentOrders] =
      await Promise.all([
        this.stats.totals(period),
        this.stats.totals(before),
        this.stats.salesByDay(period),
        this.stats.salesByDay(before),
        this.stats.topProducts(period, LIST_SIZE),
        mayRead ? this.orders.newest(LIST_SIZE) : null,
      ]);
    const [profit, profitBefore, returning, returningBefore, bySource, sizes] =
      await Promise.all([
        mayCost ? this.grossProfit(period, now.sales) : 0,
        mayCost ? this.grossProfit(before, then.sales) : 0,
        this.stats.returning(period),
        this.stats.returning(before),
        this.stats.bySource(period),
        this.stats.bestSizes(period, LIST_SIZE),
      ]);
    const kpi = <
      K extends 'sales' | 'orders' | 'aov' | 'returnRate' | 'codDue',
    >(
      key: K,
      format: 'money' | 'count' | 'percent',
    ) => ({ key, format, value: now[key], previous: then[key] });
    return {
      period,
      kpis: [
        kpi('sales', 'money'),
        kpi('orders', 'count'),
        kpi('aov', 'money'),
        kpi('returnRate', 'percent'),
        { ...kpi('codDue', 'money'), count: now.codDueOrders },
        ...(mayCost
          ? [
              {
                key: 'profit' as const,
                format: 'money' as const,
                value: profit,
                previous: profitBefore,
              },
            ]
          : []),
        ...(newFigures
          ? [
              {
                key: 'returning' as const,
                format: 'percent' as const,
                value: returning,
                previous: returningBefore,
              },
            ]
          : []),
      ],
      revenue: Array.from({ length: days }, (_, day) => {
        const date = addDays(from, day);
        return {
          date,
          value: sales.get(date) ?? 0,
          previous: salesBefore.get(addDays(date, -days)) ?? 0,
        };
      }),
      topProducts,
      ordersByStatus: now.byStatus,
      ordersBySource: bySource,
      bestSizes: sizes,
      recentOrders,
      lowStock: lowStock(await this.catalog.read()),
      recentActivity: await this.audit.latest(LIST_SIZE),
    };
  }

  /** As in the reports, but before what couriers charged and other expenses. */
  private async grossProfit(period: Period, sales: number): Promise<number> {
    const [cost, { refunds, returnedCost }] = await Promise.all([
      this.stats.cost(period),
      this.figures.returns(period),
    ]);
    return sales - refunds - cost + returnedCost;
  }
}

/**
 * The products closest to selling out of a size, each with that size in its scarcest colour. Sold
 * out ones are too late.
 */
export const lowStock = ({ active }: Pick<Catalog, 'active'>) =>
  active
    .flatMap((product) => {
      const [lowest] = stockLines(product)
        .filter((line) => line.qty > 0 && line.qty <= product.lowStockThreshold)
        .sort((a, b) => a.qty - b.qty);
      if (!lowest) return [];
      return [
        {
          id: `${product.id}:${lowest.size}`,
          productId: product.id,
          name: `${product.name} · ${lowest.size}`,
          left: lowest.qty,
          // The product's own limit (≥ 1 here, since left > 0 and left ≤ limit), for the stock bar.
          threshold: product.lowStockThreshold,
        },
      ];
    })
    .sort((a, b) => a.left - b.left)
    .slice(0, LIST_SIZE);
