import {
  Body,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { StoreController } from '../../core/store-api/store-controller.decorator.js';
import { StoreInput } from '../../core/store-api/store-input.pipe.js';
import {
  CurrentStaff,
  StaffCan,
  type SignedInStaff,
} from '../staff/staff.guard.js';
import { AdminCategoriesService } from './admin-categories.service.js';
import {
  categoryCreateSchema,
  categoryMoveSchema,
  categoryUpdateSchema,
  type CategoryCreate,
  type CategoryMove,
  type CategoryUpdate,
} from './category.schemas.js';

/** A category's id is its path, so it can take several segments of the address. */
@StoreController('admin/categories', 'Staff categories')
export class AdminCategoriesController {
  constructor(private readonly categories: AdminCategoriesService) {}

  @Get()
  @StaffCan('categories.view')
  @ApiOperation({ summary: 'The whole tree as rows' })
  list() {
    return this.categories.list();
  }

  @Post()
  @StaffCan('categories.create')
  @ApiOperation({ summary: 'Add a shop category to a group' })
  create(
    @Body(new StoreInput(categoryCreateSchema)) body: CategoryCreate,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.categories.create(body, staff);
  }

  @Post('move')
  @HttpCode(204)
  @StaffCan('categories.edit')
  @ApiOperation({ summary: 'Move a category up or down in its group' })
  async move(
    @Body(new StoreInput(categoryMoveSchema)) body: CategoryMove,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    await this.categories.move(body, staff);
  }

  @Get('*path')
  @StaffCan('categories.view')
  @ApiOperation({ summary: 'One category, as the editor needs it' })
  detail(@Param('path') segments: string[]) {
    return this.categories.detail(segments.join('/'));
  }

  @Patch('*path')
  @StaffCan('categories.edit')
  @ApiOperation({ summary: 'Save the editor' })
  update(
    @Param('path') segments: string[],
    @Body(new StoreInput(categoryUpdateSchema)) body: CategoryUpdate,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.categories.update(segments.join('/'), body, staff);
  }

  @Delete('*path')
  @HttpCode(204)
  @StaffCan('categories.delete')
  @ApiOperation({ summary: 'Delete an empty shop category' })
  async remove(
    @Param('path') segments: string[],
    @CurrentStaff() staff: SignedInStaff,
  ) {
    await this.categories.remove(segments.join('/'), staff);
  }
}
