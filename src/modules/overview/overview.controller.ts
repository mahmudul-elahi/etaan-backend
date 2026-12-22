import { Get, Query } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { StoreController } from '../../core/store-api/store-controller.decorator.js';
import { StoreInput } from '../../core/store-api/store-input.pipe.js';
import {
  CurrentStaff,
  StaffCan,
  type SignedInStaff,
} from '../staff/staff.guard.js';
import { overviewQuerySchema, type OverviewQuery } from './overview-period.js';
import { OverviewService } from './overview.service.js';

@StoreController('admin/overview', 'Staff overview')
export class OverviewController {
  constructor(private readonly overview: OverviewService) {}

  @Get()
  @StaffCan('overview.view')
  @ApiOperation({ summary: 'Sales figures, low stock and recent activity' })
  get(
    @Query(new StoreInput(overviewQuerySchema)) query: OverviewQuery,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.overview.overview(query, staff);
  }
}
