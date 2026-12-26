import { Delete, Get, HttpCode, Param, Query } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { StoreController } from '../../core/store-api/store-controller.decorator.js';
import { StoreInput } from '../../core/store-api/store-input.pipe.js';
import {
  CurrentStaff,
  StaffCan,
  type SignedInStaff,
} from '../staff/staff.guard.js';
import {
  photoListSchema,
  PhotoLibraryService,
  type PhotoList,
} from './photo-library.service.js';

@StoreController('admin/media', 'Staff photo library')
export class PhotoLibraryController {
  constructor(private readonly library: PhotoLibraryService) {}

  @Get()
  @StaffCan('media.view')
  @ApiOperation({ summary: 'Uploaded photos and where they are shown' })
  list(@Query(new StoreInput(photoListSchema)) query: PhotoList) {
    return this.library.list(query);
  }

  @Delete(':id')
  @HttpCode(204)
  @StaffCan('media.delete')
  @ApiOperation({ summary: 'Delete a photo nothing uses' })
  delete(@Param('id') id: string, @CurrentStaff() staff: SignedInStaff) {
    return this.library.delete(id, staff);
  }
}
