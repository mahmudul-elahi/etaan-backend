import {
  Body,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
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
import { ProductChangesService } from './product-changes.service.js';
import { ProductEditorService } from './product-editor.service.js';
import { ProductImportService } from './product-import.service.js';
import { ProductToolsService } from './product-tools.service.js';
import {
  arrangeQuerySchema,
  arrangeSchema,
  changePreviewSchema,
  changesSchema,
  costSchema,
  importSchema,
  quickSchema,
  type Arrange,
  type ChangePreview,
  type Changes,
  type ProductImport,
  type QuickChange,
} from './product.schemas.js';

/** Beside the editor: a file of products, many at once, their order and their cost. */
@StoreController('admin/products', 'Staff product tools')
export class ProductToolsController {
  constructor(
    private readonly importer: ProductImportService,
    private readonly changes: ProductChangesService,
    private readonly tools: ProductToolsService,
    private readonly editor: ProductEditorService,
  ) {}

  @Post('import')
  @HttpCode(200)
  @StaffCan('products.create')
  @Repeatable()
  @ApiOperation({ summary: 'Drafts from the lines of a file' })
  import(
    @Body(new StoreInput(importSchema)) body: ProductImport,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.importer.import(body, staff);
  }

  @Get('arrange')
  @StaffCan('categories.view')
  @ApiOperation({ summary: 'The products in front of a category' })
  arranged(
    @Query(new StoreInput(arrangeQuerySchema)) query: { category: string },
  ) {
    return this.tools.arranged(query.category);
  }

  @Put('arrange')
  @StaffCan('categories.edit')
  @ApiOperation({ summary: 'Put products in front of a category' })
  arrange(
    @Body(new StoreInput(arrangeSchema)) body: Arrange,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.tools.arrange(body, staff);
  }

  @Get('changes')
  @StaffCan('products.approve')
  @ApiOperation({ summary: 'The last 50 changes of many products' })
  listChanges() {
    return this.changes.list();
  }

  @Post('changes/preview')
  @HttpCode(200)
  @StaffCan('products.approve')
  @ApiOperation({ summary: 'What a change would do; saves nothing' })
  preview(@Body(new StoreInput(changePreviewSchema)) body: ChangePreview) {
    return this.changes.preview(body);
  }

  @Post('changes')
  @HttpCode(200)
  @StaffCan('products.approve')
  @Repeatable()
  @ApiOperation({ summary: 'Do what the preview showed' })
  apply(
    @Body(new StoreInput(changesSchema)) body: Changes,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.changes.apply(body, staff);
  }

  @Post('changes/:id/back')
  @HttpCode(200)
  @StaffCan('products.approve')
  @Repeatable()
  @ApiOperation({ summary: 'Take a change back, within a day' })
  back(@Param('id') id: string, @CurrentStaff() staff: SignedInStaff) {
    return this.changes.back(id, staff);
  }

  @Patch(':id/quick')
  @StaffCan('products.edit')
  @ApiOperation({ summary: 'Price, status and category from the list' })
  quick(
    @Param('id') id: string,
    @Body(new StoreInput(quickSchema)) body: QuickChange,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.editor.quick(id, body, staff);
  }

  @Get(':id/cost')
  @StaffCan('products.cost')
  @ApiOperation({ summary: 'What a piece costs the shop' })
  cost(@Param('id') id: string) {
    return this.tools.cost(id);
  }

  @Put(':id/cost')
  @StaffCan('products.cost')
  @ApiOperation({ summary: 'Set what a piece costs the shop' })
  setCost(
    @Param('id') id: string,
    @Body(new StoreInput(costSchema)) body: { cost: number | null },
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.tools.setCost(id, body.cost, staff);
  }
}
