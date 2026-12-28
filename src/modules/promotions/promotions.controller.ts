import {
  Body,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { Repeatable } from '../../core/store-api/repeatable.decorator.js';
import { StoreController } from '../../core/store-api/store-controller.decorator.js';
import { StoreInput } from '../../core/store-api/store-input.pipe.js';
import {
  CurrentStaff,
  StaffCan,
  type SignedInStaff,
} from '../staff/staff.guard.js';
import { DiscountsService } from './discounts.service.js';
import { FlashSalesService } from './flash-sales.service.js';
import {
  categoryProductsSchema,
  discountCreateSchema,
  discountListSchema,
  discountUpdateSchema,
  flashCreateSchema,
  flashListSchema,
  flashUpdateSchema,
  type DiscountCreate,
  type DiscountList,
  type DiscountUpdate,
  type FlashCreate,
  type FlashList,
  type FlashUpdate,
} from './promotion.schemas.js';

@StoreController('admin', 'Staff promotions')
export class PromotionsController {
  constructor(
    private readonly discounts: DiscountsService,
    private readonly flashSales: FlashSalesService,
  ) {}

  @Get('discounts')
  @StaffCan('promotions.view')
  @ApiOperation({ summary: 'Discount codes, newest first' })
  listDiscounts(
    @Query(new StoreInput(discountListSchema)) query: DiscountList,
  ) {
    return this.discounts.list(query);
  }

  @Get('discounts/:id')
  @StaffCan('promotions.view')
  @ApiOperation({ summary: 'One discount code' })
  discount(@Param('id') id: string) {
    return this.discounts.one(id);
  }

  @Post('discounts')
  @StaffCan('promotions.create')
  @Repeatable()
  @ApiOperation({ summary: 'Add a discount code' })
  createDiscount(
    @Body(new StoreInput(discountCreateSchema)) body: DiscountCreate,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.discounts.create(body, staff);
  }

  @Patch('discounts/:id')
  @StaffCan('promotions.edit')
  @ApiOperation({ summary: 'Save a discount code' })
  updateDiscount(
    @Param('id') id: string,
    @Body(new StoreInput(discountUpdateSchema)) body: DiscountUpdate,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.discounts.update(id, body, staff);
  }

  @Delete('discounts/:id')
  @HttpCode(204)
  @StaffCan('promotions.delete')
  @ApiOperation({ summary: 'Delete a code nobody has used' })
  async removeDiscount(
    @Param('id') id: string,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    await this.discounts.remove(id, staff);
  }

  @Get('promotions/category-products')
  @StaffCan('promotions.view')
  @ApiOperation({ summary: 'The products of a category, for a flash sale' })
  categoryProducts(
    @Query(new StoreInput(categoryProductsSchema))
    { categoryId }: { categoryId: string },
  ) {
    return this.flashSales.categoryProducts(categoryId);
  }

  @Get('flash-sales')
  @StaffCan('promotions.view')
  @ApiOperation({ summary: 'Flash sales, the latest first' })
  listSales(@Query(new StoreInput(flashListSchema)) query: FlashList) {
    return this.flashSales.list(query);
  }

  @Get('flash-sales/:id')
  @StaffCan('promotions.view')
  @ApiOperation({ summary: 'One flash sale, with its products' })
  sale(@Param('id') id: string) {
    return this.flashSales.one(id);
  }

  @Post('flash-sales')
  @StaffCan('promotions.create')
  @Repeatable()
  @ApiOperation({ summary: 'Plan a flash sale' })
  createSale(
    @Body(new StoreInput(flashCreateSchema)) body: FlashCreate,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.flashSales.create(body, staff);
  }

  @Patch('flash-sales/:id')
  @StaffCan('promotions.edit')
  @ApiOperation({ summary: 'Save a flash sale that is not over' })
  updateSale(
    @Param('id') id: string,
    @Body(new StoreInput(flashUpdateSchema)) body: FlashUpdate,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.flashSales.update(id, body, staff);
  }

  @Post('flash-sales/:id/end')
  @HttpCode(200)
  @StaffCan('promotions.edit')
  @ApiOperation({ summary: 'End it now' })
  endSale(@Param('id') id: string, @CurrentStaff() staff: SignedInStaff) {
    return this.flashSales.end(id, staff);
  }

  @Delete('flash-sales/:id')
  @HttpCode(204)
  @StaffCan('promotions.delete')
  @ApiOperation({ summary: 'Delete one that has not started' })
  async removeSale(
    @Param('id') id: string,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    await this.flashSales.remove(id, staff);
  }
}
