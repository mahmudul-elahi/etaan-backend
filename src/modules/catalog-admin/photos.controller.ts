import {
  Body,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { raw, type Request, type Response } from 'express';
import type { z } from 'zod';
import { FromBrowser, type Browser } from '../../core/store-api/browser.js';
import { StoreController } from '../../core/store-api/store-controller.decorator.js';
import { StoreError } from '../../core/store-api/store-error.js';
import { StoreInput } from '../../core/store-api/store-input.pipe.js';
import { StaffCan } from '../staff/staff.guard.js';
import { IMMUTABLE } from '../media/media-storage.js';
import {
  MAX_BYTES,
  PhotoUploadsService,
  uploadBytesSchema,
  uploadRequestSchema,
} from './photo-uploads.service.js';
import { PHOTO_TYPE } from './product-photos.js';

/** Photos of products and categories, and pictures for the content pages. */
const UPLOADERS = ['products.edit', 'categories.edit', 'media.create'] as const;

const photoBytes = raw({ type: PHOTO_TYPE, limit: MAX_BYTES });

/** The photo itself as the body. Read only here, after the guards: nobody else's 3 MB count. */
async function bytesIn(request: Request, response: Response) {
  await new Promise<void>((resolve, reject) => {
    photoBytes(request, response, (error?: unknown) =>
      error ? reject(error as Error) : resolve(),
    );
  }).catch(() => undefined);
  const body: unknown = request.body;
  if (Buffer.isBuffer(body) && body.length > 0) return body;
  throw new StoreError(422, 'VALIDATION_FAILED', 'Send one WebP photo.');
}

@StoreController('', 'Product photos')
export class PhotosController {
  constructor(private readonly photos: PhotoUploadsService) {}

  @Post('admin/media/upload-url')
  @HttpCode(200)
  @StaffCan(...UPLOADERS)
  @ApiOperation({ summary: 'Step 1: announce a photo' })
  announce(
    @Body(new StoreInput(uploadRequestSchema))
    body: z.output<typeof uploadRequestSchema>,
    @FromBrowser() browser: Browser | null,
  ) {
    // Where the caller's own pages send it: the storefront passes it on to `receive` below.
    return this.photos.announce(body, browser ? '/admin/api/media' : '/media');
  }

  @Put('admin/media/:id/upload')
  @HttpCode(204)
  @StaffCan(...UPLOADERS)
  @ApiOperation({
    summary: 'Step 2: send its bytes (as they are, or as base64 in JSON)',
  })
  async receive(
    @Param('id') id: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @FromBrowser() browser: Browser | null,
  ) {
    const bytes = browser
      ? await bytesIn(request, response)
      : Buffer.from(
          new StoreInput(uploadBytesSchema).transform(request.body).data,
          'base64',
        );
    await this.photos.receive(id, bytes);
  }

  @Post('admin/media/:id/confirm')
  @HttpCode(200)
  @StaffCan(...UPLOADERS)
  @ApiOperation({ summary: 'Step 3: keep it' })
  confirm(@Param('id') id: string) {
    return this.photos.confirm(id);
  }

  @Get('media/:id')
  @ApiOperation({ summary: 'A photo: the file, or as base64 in JSON' })
  async read(
    @Param('id') id: string,
    @FromBrowser() browser: Browser | null,
    @Res({ passthrough: true }) response: Response,
  ) {
    const bytes = await this.photos.read(id);
    if (!browser)
      return { contentType: PHOTO_TYPE, data: bytes.toString('base64') };
    response.setHeader('Cache-Control', IMMUTABLE);
    return new StreamableFile(bytes, { type: PHOTO_TYPE });
  }
}
