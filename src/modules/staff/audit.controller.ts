import { Get, Query } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { StoreController } from '../../core/store-api/store-controller.decorator.js';
import { StoreInput } from '../../core/store-api/store-input.pipe.js';
import { AuditService } from './audit.service.js';
import { StaffCan } from './staff.guard.js';
import { auditQuerySchema, type AuditQuery } from './staff.schemas.js';

@StoreController('admin/audit', 'Audit log')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  @StaffCan('audit.view')
  @ApiOperation({ summary: 'Who changed what, newest first' })
  list(@Query(new StoreInput(auditQuerySchema)) query: AuditQuery) {
    return this.audit.list(query);
  }
}
