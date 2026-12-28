import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { ReportsModule } from '../reports/reports.module.js';
import { StaffModule } from '../staff/staff.module.js';
import { OverviewController } from './overview.controller.js';
import { OverviewService } from './overview.service.js';

/** The staff console's first page: /api/admin/overview. */
@Module({
  imports: [CatalogModule, OrdersModule, ReportsModule, StaffModule],
  controllers: [OverviewController],
  providers: [OverviewService],
})
export class OverviewModule {}
