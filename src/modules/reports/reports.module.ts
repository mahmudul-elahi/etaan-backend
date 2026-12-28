import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { StaffModule } from '../staff/staff.module.js';
import { ReportFigures } from './report-figures.service.js';
import { ReportsController } from './reports.controller.js';
import { ReportsService } from './reports.service.js';

/** Reports over the orders of a period: /api/admin/reports. */
@Module({
  imports: [CatalogModule, StaffModule],
  controllers: [ReportsController],
  providers: [ReportsService, ReportFigures],
  exports: [ReportFigures],
})
export class ReportsModule {}
