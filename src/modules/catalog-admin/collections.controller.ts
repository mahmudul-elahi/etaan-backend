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
import {
  collectionCreateSchema,
  collectionListSchema,
  collectionUpdateSchema,
  type CollectionCreate,
  type CollectionList,
  type CollectionUpdate,
} from './collection.schemas.js';
import { CollectionsService } from './collections.service.js';

@StoreController('admin/collections', 'Staff collections')
export class CollectionsController {
  constructor(private readonly collections: CollectionsService) {}

  @Get()
  @StaffCan('categories.view')
  @ApiOperation({ summary: 'Collections, the last changed first' })
  list(@Query(new StoreInput(collectionListSchema)) query: CollectionList) {
    return this.collections.list(query);
  }

  @Get('options')
  @StaffCan('categories.view', 'content.view')
  @ApiOperation({ summary: 'Those that are switched on, for a choice' })
  options() {
    return this.collections.options();
  }

  @Get(':id')
  @StaffCan('categories.view')
  @ApiOperation({ summary: 'One collection, with its products' })
  one(@Param('id') id: string) {
    return this.collections.one(id);
  }

  @Post()
  @StaffCan('categories.create')
  @Repeatable()
  @ApiOperation({ summary: 'Add a collection' })
  create(
    @Body(new StoreInput(collectionCreateSchema)) body: CollectionCreate,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.collections.create(body, staff);
  }

  @Patch(':id')
  @StaffCan('categories.edit')
  @ApiOperation({ summary: 'Save a collection' })
  update(
    @Param('id') id: string,
    @Body(new StoreInput(collectionUpdateSchema)) body: CollectionUpdate,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.collections.update(id, body, staff);
  }

  @Delete(':id')
  @HttpCode(204)
  @StaffCan('categories.delete')
  @ApiOperation({ summary: 'Put a collection in the bin' })
  async remove(@Param('id') id: string, @CurrentStaff() staff: SignedInStaff) {
    await this.collections.remove(id, staff);
  }
}
