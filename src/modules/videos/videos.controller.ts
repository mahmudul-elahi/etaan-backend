import {
  Body,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Req,
  Res,
} from '@nestjs/common';
import { InjectDisk, serveFile, type StorageDisk } from '@nestjs/storage';
import { ApiOperation, ApiProduces } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import { Repeatable } from '../../core/store-api/repeatable.decorator.js';
import { StoreController } from '../../core/store-api/store-controller.decorator.js';
import { notFound } from '../../core/store-api/store-error.js';
import { StoreInput } from '../../core/store-api/store-input.pipe.js';
import { IMMUTABLE, MEDIA_DISK } from '../media/media-storage.js';
import { StaffCan } from '../staff/staff.guard.js';
import { fileKey, isFileId } from './video-files.js';
import {
  videoAnnouncedSchema,
  videoPartSchema,
  VideosService,
} from './videos.service.js';

/** Videos for the banners of the home page. */
@StoreController('', 'Videos')
export class VideosController {
  constructor(
    private readonly videos: VideosService,
    @InjectDisk(MEDIA_DISK) private readonly disk: StorageDisk,
  ) {}

  @Post('admin/videos')
  @StaffCan('content.edit')
  @Repeatable()
  @ApiOperation({ summary: 'Step 1: announce a video' })
  announce(
    @Body(new StoreInput(videoAnnouncedSchema))
    body: z.output<typeof videoAnnouncedSchema>,
  ) {
    return this.videos.announce(body);
  }

  @Put('admin/videos/:id/parts/:n')
  @HttpCode(204)
  @StaffCan('content.edit')
  @ApiOperation({
    summary: 'Step 2: send a piece; the same one may come twice',
  })
  receive(
    @Param('id') id: string,
    @Param('n') n: string,
    @Body(new StoreInput(videoPartSchema))
    { data }: z.output<typeof videoPartSchema>,
  ) {
    return this.videos.receive(id, n, Buffer.from(data, 'base64'));
  }

  @Post('admin/videos/:id/complete')
  @HttpCode(200)
  @StaffCan('content.edit')
  @ApiOperation({ summary: 'Step 3: all pieces are there; the work starts' })
  complete(@Param('id') id: string) {
    return this.videos.complete(id);
  }

  @Get('admin/videos/:id')
  @StaffCan('content.edit')
  @ApiOperation({ summary: 'How far it is' })
  one(@Param('id') id: string) {
    return this.videos.one(id);
  }

  @Get('media/video/:fileId')
  @ApiOperation({
    summary: 'A file of a video, not JSON; takes Range requests',
  })
  @ApiProduces('video/mp4')
  async file(
    @Param('fileId') fileId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!isFileId(fileId)) throw notFound('No such video.');
    const file = await serveFile(this.disk, fileKey(fileId), {
      req,
      res,
      disposition: 'inline',
      cacheControl: IMMUTABLE,
    });
    if (req.method !== 'HEAD' || !file) return file;
    // Only the headers: without this the whole file would be read for nothing.
    file.getStream().destroy();
    const { type, length } = file.getHeaders();
    res.setHeader('Content-Type', type);
    res.setHeader('Content-Length', String(length));
    return undefined;
  }
}
