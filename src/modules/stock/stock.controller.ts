import { Body, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { versionSchema } from '../../core/store-api/fields.js';
import { Repeatable } from '../../core/store-api/repeatable.decorator.js';
import { StoreController } from '../../core/store-api/store-controller.decorator.js';
import { StoreInput } from '../../core/store-api/store-input.pipe.js';
import {
  CurrentStaff,
  StaffCan,
  type SignedInStaff,
} from '../staff/staff.guard.js';
import { PurchasesService } from './purchases.service.js';
import {
  purchaseCreateSchema,
  purchaseListSchema,
  purchaseUpdateSchema,
  stockAdjustSchema,
  stockCountSchema,
  stockHistorySchema,
  stockListSchema,
  supplierCreateSchema,
  supplierListSchema,
  supplierUpdateSchema,
  type PurchaseCreate,
  type PurchaseList,
  type PurchaseUpdate,
  type StockAdjust,
  type StockCount,
  type StockHistory,
  type StockList,
  type SupplierCreate,
  type SupplierList,
  type SupplierUpdate,
} from './stock.schemas.js';
import { StockService } from './stock.service.js';
import { SuppliersService } from './suppliers.service.js';

@StoreController('admin', 'Staff stock')
export class StockController {
  constructor(
    private readonly stock: StockService,
    private readonly suppliers: SuppliersService,
    private readonly purchases: PurchasesService,
  ) {}

  @Get('stock')
  @StaffCan('inventory.view')
  @ApiOperation({ summary: 'The stock of every colour and size' })
  list(@Query(new StoreInput(stockListSchema)) query: StockList) {
    return this.stock.list(query);
  }

  @Get('stock/history')
  @StaffCan('inventory.view')
  @ApiOperation({ summary: 'Every change of stock, newest first' })
  history(@Query(new StoreInput(stockHistorySchema)) query: StockHistory) {
    return this.stock.history(query);
  }

  @Post('stock/count')
  @HttpCode(200)
  @StaffCan('inventory.edit')
  @Repeatable()
  @ApiOperation({ summary: 'Save what was counted on the shelf' })
  count(
    @Body(new StoreInput(stockCountSchema)) body: StockCount,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.stock.count(body, staff);
  }

  @Post('stock/adjust')
  @HttpCode(200)
  @StaffCan('inventory.edit')
  @Repeatable()
  @ApiOperation({ summary: 'Pieces that were damaged, lost, found or given' })
  adjust(
    @Body(new StoreInput(stockAdjustSchema)) body: StockAdjust,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.stock.adjust(body, staff);
  }

  @Get('suppliers')
  @StaffCan('purchases.view')
  @ApiOperation({ summary: 'Suppliers, with what was bought from each' })
  listSuppliers(
    @Query(new StoreInput(supplierListSchema)) query: SupplierList,
  ) {
    return this.suppliers.list(query);
  }

  @Get('suppliers/options')
  @StaffCan('purchases.view')
  @ApiOperation({ summary: 'Suppliers to choose from' })
  supplierOptions() {
    return this.suppliers.options();
  }

  @Get('suppliers/:id')
  @StaffCan('purchases.view')
  @ApiOperation({ summary: 'One supplier' })
  supplier(@Param('id') id: string) {
    return this.suppliers.one(id);
  }

  @Post('suppliers')
  @StaffCan('purchases.create')
  @Repeatable()
  @ApiOperation({ summary: 'Add a supplier' })
  createSupplier(
    @Body(new StoreInput(supplierCreateSchema)) body: SupplierCreate,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.suppliers.create(body, staff);
  }

  @Patch('suppliers/:id')
  @StaffCan('purchases.edit')
  @ApiOperation({ summary: 'Save a supplier' })
  updateSupplier(
    @Param('id') id: string,
    @Body(new StoreInput(supplierUpdateSchema)) body: SupplierUpdate,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.suppliers.update(id, body, staff);
  }

  @Get('purchases')
  @StaffCan('purchases.view')
  @ApiOperation({ summary: 'Purchases, newest day first' })
  listPurchases(
    @Query(new StoreInput(purchaseListSchema)) query: PurchaseList,
  ) {
    return this.purchases.list(query);
  }

  @Get('purchases/:id')
  @StaffCan('purchases.view')
  @ApiOperation({ summary: 'One purchase' })
  purchase(@Param('id') id: string) {
    return this.purchases.one(id);
  }

  @Post('purchases')
  @StaffCan('purchases.create')
  @Repeatable()
  @ApiOperation({ summary: 'Write down a purchase, as a draft' })
  createPurchase(
    @Body(new StoreInput(purchaseCreateSchema)) body: PurchaseCreate,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.purchases.create(body, staff);
  }

  @Patch('purchases/:id')
  @StaffCan('purchases.edit')
  @ApiOperation({ summary: 'Save a draft' })
  updatePurchase(
    @Param('id') id: string,
    @Body(new StoreInput(purchaseUpdateSchema)) body: PurchaseUpdate,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.purchases.update(id, body, staff);
  }

  @Post('purchases/:id/receive')
  @HttpCode(200)
  @StaffCan('purchases.edit')
  @ApiOperation({ summary: 'The goods came: fill the stock, once' })
  receive(
    @Param('id') id: string,
    @Body(new StoreInput(versionSchema)) { version }: { version: number },
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.purchases.receive(id, version, staff);
  }

  @Post('purchases/:id/cancel')
  @HttpCode(200)
  @StaffCan('purchases.edit')
  @ApiOperation({ summary: 'Give up a draft' })
  cancel(
    @Param('id') id: string,
    @Body(new StoreInput(versionSchema)) { version }: { version: number },
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.purchases.cancel(id, version, staff);
  }
}
