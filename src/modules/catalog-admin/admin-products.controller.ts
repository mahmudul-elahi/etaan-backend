import {
  Body,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  StreamableFile,
} from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { FromBrowser, type Browser } from '../../core/store-api/browser.js';
import { StoreController } from '../../core/store-api/store-controller.decorator.js';
import { StoreInput } from '../../core/store-api/store-input.pipe.js';
import { dhakaDay } from '../../core/time/dhaka-day.js';
import {
  CurrentStaff,
  StaffCan,
  type SignedInStaff,
} from '../staff/staff.guard.js';
import { AdminProductsService } from './admin-products.service.js';
import { ProductEditorService } from './product-editor.service.js';
import { productsCsv } from './products-csv.js';
import {
  adminProductListSchema,
  productBulkSchema,
  productCreateSchema,
  productExportSchema,
  productUpdateSchema,
  stockUpdateSchema,
  type AdminProductList,
  type ProductBulk,
  type ProductExport,
  type ProductInput,
  type ProductUpdate,
  type StockUpdate,
} from './product.schemas.js';

@StoreController('admin/products', 'Staff products')
export class AdminProductsController {
  constructor(
    private readonly products: AdminProductsService,
    private readonly editor: ProductEditorService,
  ) {}

  @Get()
  @StaffCan('products.view')
  @ApiOperation({ summary: 'Products of every status, 50 per page' })
  list(@Query(new StoreInput(adminProductListSchema)) query: AdminProductList) {
    return this.products.list(query);
  }

  @Get('options')
  @StaffCan('products.view')
  @ApiOperation({ summary: 'What filters and the editor offer' })
  options() {
    return this.products.options();
  }

  @Get('export')
  @StaffCan('products.export')
  @ApiOperation({ summary: 'The filtered list or the ticked rows, up to 5000' })
  async export(
    @Query(new StoreInput(productExportSchema)) query: ProductExport,
    @FromBrowser() browser: Browser | null,
  ) {
    const found = await this.products.export(query);
    if (!browser) return found;
    return new StreamableFile(Buffer.from(productsCsv(found.items)), {
      type: 'text/csv; charset=utf-8',
      disposition: `attachment; filename="products-${dhakaDay(new Date())}.csv"`,
    });
  }

  @Post('bulk')
  @HttpCode(200)
  @StaffCan('products.edit')
  @ApiOperation({ summary: 'Publish, archive or move up to 100 products' })
  bulk(
    @Body(new StoreInput(productBulkSchema)) body: ProductBulk,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.editor.bulk(body, staff);
  }

  @Post()
  @StaffCan('products.create')
  @ApiOperation({ summary: 'Add a product' })
  create(
    @Body(new StoreInput(productCreateSchema)) body: ProductInput,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.editor.create(body, staff);
  }

  @Get(':id')
  @StaffCan('products.view')
  @ApiOperation({ summary: 'One product, as the editor needs it' })
  detail(@Param('id') id: string) {
    return this.products.detail(id);
  }

  @Patch(':id')
  @StaffCan('products.edit')
  @ApiOperation({ summary: 'Save the editor' })
  update(
    @Param('id') id: string,
    @Body(new StoreInput(productUpdateSchema)) body: ProductUpdate,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.editor.update(id, body, staff);
  }

  @Delete(':id')
  @HttpCode(204)
  @StaffCan('products.delete')
  @ApiOperation({ summary: 'Delete a draft that was never published' })
  async remove(@Param('id') id: string, @CurrentStaff() staff: SignedInStaff) {
    await this.editor.remove(id, staff);
  }

  @Post(':id/duplicate')
  @StaffCan('products.create')
  @ApiOperation({ summary: 'Copy a product into a new draft' })
  duplicate(@Param('id') id: string, @CurrentStaff() staff: SignedInStaff) {
    return this.editor.duplicate(id, staff);
  }

  @Patch(':id/stock')
  @StaffCan('inventory.edit')
  @ApiOperation({ summary: 'Set the stock of some colours and sizes' })
  stock(
    @Param('id') id: string,
    @Body(new StoreInput(stockUpdateSchema)) body: StockUpdate,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.editor.setStock(id, body, staff);
  }
}
