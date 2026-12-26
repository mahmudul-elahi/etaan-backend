import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { StaffModule } from '../staff/staff.module.js';
import { DiscountsService } from './discounts.service.js';
import { FlashSalesService } from './flash-sales.service.js';
import { PromotionsController } from './promotions.controller.js';

/**
 * Discount codes and flash sales: /api/admin/discounts and /api/admin/flash-sales. What a code
 * takes off is in discount-rules.ts, for the bag, the checkout and the order desk alike.
 */
@Module({
  imports: [CatalogModule, StaffModule],
  controllers: [PromotionsController],
  providers: [DiscountsService, FlashSalesService],
})
export class PromotionsModule {}
