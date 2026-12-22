import { Body, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import type { z } from 'zod';
import { StoreController } from '../../core/store-api/store-controller.decorator.js';
import { StoreInput } from '../../core/store-api/store-input.pipe.js';
import { StaffCan } from '../staff/staff.guard.js';
import {
  PhotoUploadsService,
  uploadBytesSchema,
  uploadRequestSchema,
} from './photo-uploads.service.js';

@StoreController('', 'Product photos')
export class PhotosController {
  constructor(private readonly photos: PhotoUploadsService) {}

  @Post('admin/media/upload-url')
  @HttpCode(200)
  @StaffCan('products.edit')
  @ApiOperation({ summary: 'Step 1: announce a photo' })
  announce(
    @Body(new StoreInput(uploadRequestSchema))
    body: z.output<typeof uploadRequestSchema>,
  ) {
    return this.photos.announce(body);
  }

  @Put('admin/media/:id/upload')
  @HttpCode(204)
  @StaffCan('products.edit')
  @ApiOperation({ summary: 'Step 2: send its bytes (base64)' })
  async receive(
    @Param('id') id: string,
    @Body(new StoreInput(uploadBytesSchema)) body: { data: string },
  ) {
    await this.photos.receive(id, body.data);
  }

  @Post('admin/media/:id/confirm')
  @HttpCode(200)
  @StaffCan('products.edit')
  @ApiOperation({ summary: 'Step 3: keep it' })
  confirm(@Param('id') id: string) {
    return this.photos.confirm(id);
  }

  @Get('media/:id')
  @ApiOperation({ summary: 'The bytes of a photo (base64)' })
  read(@Param('id') id: string) {
    return this.photos.read(id);
  }
}
