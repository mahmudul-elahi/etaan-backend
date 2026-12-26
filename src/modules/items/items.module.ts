import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { StaffModule } from '../staff/staff.module.js';
import { ItemsController } from './items.controller.js';
import { ItemsService } from './items.service.js';

/** One call for many things (/api/admin/items) and the bin, for the kinds features register. */
@Module({
  imports: [CatalogModule, StaffModule],
  controllers: [ItemsController],
  providers: [ItemsService],
  exports: [ItemsService],
})
export class ItemsModule {}
