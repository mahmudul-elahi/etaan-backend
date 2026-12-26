import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { StaffModule } from '../staff/staff.module.js';
import { ListsController } from './lists.controller.js';
import { ListsService } from './lists.service.js';

/**
 * /api/admin/lists: colours, size sets, product types, fits, seasons, order tags, expense kinds
 * and return reasons, as the owner keeps them.
 */
@Module({
  imports: [CatalogModule, StaffModule],
  controllers: [ListsController],
  providers: [ListsService],
})
export class ListsModule {}
