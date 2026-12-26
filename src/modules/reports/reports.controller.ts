import { Get, Param, Query } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { StoreController } from '../../core/store-api/store-controller.decorator.js';
import { notFound } from '../../core/store-api/store-error.js';
import { StoreInput } from '../../core/store-api/store-input.pipe.js';
import {
  CurrentStaff,
  StaffCan,
  type SignedInStaff,
} from '../staff/staff.guard.js';
import {
  REPORT_KINDS,
  reportQuerySchema,
  type ReportQuery,
} from './report.schemas.js';
import { ReportsService } from './reports.service.js';

@StoreController('admin/reports', 'Staff reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get(':kind')
  @StaffCan('reports.view')
  @ApiOperation({ summary: 'A report over up to 366 days' })
  report(
    @Param('kind') name: string,
    @Query(new StoreInput(reportQuerySchema)) query: ReportQuery,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    const kind = REPORT_KINDS.find((entry) => entry === name);
    if (!kind) throw notFound('This report does not exist.');
    return this.reports.report(kind, query, staff);
  }
}
