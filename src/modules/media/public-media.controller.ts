import { Get, NotFoundException, Param, Req, Res } from '@nestjs/common';
import { InjectDisk, serveFile, type StorageDisk } from '@nestjs/storage';
import { ApiOkResponse, ApiOperation, ApiProduces } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { PublicController } from '../../core/decorators/public-controller.decorator.js';
import { FILES_PREFIX, IMMUTABLE, MEDIA_DISK } from './media-storage.js';

/** A stored file name: the random id the upload got, an optional -thumb / -poster / -v (compressed video), and an extension. */
const FILE_NAME =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(-(thumb|poster|v))?(\.[a-z0-9]{1,10})?$/;

@PublicController('media', 'Media')
export class PublicMediaController {
  constructor(@InjectDisk(MEDIA_DISK) private readonly disk: StorageDisk) {}

  @Get('files/:name')
  @ApiOperation({
    summary: 'A media file',
    description:
      'The `url` and `thumbnailUrl` the media API returns point here (unless MEDIA_PUBLIC_URL points elsewhere). ' +
      'Supports Range requests, so videos can seek. Cached for a year: a file never changes at its URL.',
  })
  @ApiProduces('*/*')
  @ApiOkResponse({ description: 'The file' })
  serve(
    @Param('name') name: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!FILE_NAME.test(name)) throw new NotFoundException();
    // inline shows images, video, audio and PDFs in the browser; serveFile downloads anything that could run script.
    return serveFile(this.disk, `${FILES_PREFIX}${name}`, {
      req,
      res,
      disposition: 'inline',
      cacheControl: IMMUTABLE,
    });
  }
}
