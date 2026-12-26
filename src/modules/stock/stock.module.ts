import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { StaffModule } from '../staff/staff.module.js';
import { PurchasesService } from './purchases.service.js';
import { StockController } from './stock.controller.js';
import { StockService } from './stock.service.js';
import { SuppliersService } from './suppliers.service.js';

/** The stock, its history, suppliers and purchases. Whatever changes stock uses stock-moves.ts. */
@Module({
  imports: [CatalogModule, StaffModule],
  controllers: [StockController],
  providers: [StockService, SuppliersService, PurchasesService],
})
export class StockModule {}
