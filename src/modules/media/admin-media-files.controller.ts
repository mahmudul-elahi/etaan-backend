import {
  BadRequestException,
  Body,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { FilesInterceptor } from '@nestjs/platform-express';
import {
  InjectDisk,
  type StorageDisk,
  type StoredUpload,
} from '@nestjs/storage';
import {
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
} from '@nestjs/swagger';
import { z } from 'zod';
import { AdminController } from '../../core/decorators/admin-controller.decorator.js';
import { errorResponseSchema } from '../../core/schemas/error.schema.js';
import type { User } from '../users/user.types.js';
import {
  filePageResponseSchema,
  fileResponseSchema,
  idParamSchema,
  listFilesQuerySchema,
  updateFileSchema,
  uploadBodySchema,
  type ListFilesQuery,
  type UpdateFileDto,
} from './dto/media.schemas.js';
import { MediaFilesService } from './media-files.service.js';
import { MEDIA_DISK } from './media-storage.js';

@AdminController('media/files', 'Media')
@ApiNotFoundResponse({
  description: 'File or folder not found',
  standardSchema: errorResponseSchema,
})
export class AdminMediaFilesController {
  constructor(
    private readonly files: MediaFilesService,
    @InjectDisk(MEDIA_DISK) private readonly disk: StorageDisk,
  ) {}

  @Post()
  // Size and count limits and the storage engine come from MulterModule in MediaModule (set in .env).
  @UseInterceptors(FilesInterceptor('files'))
  @ApiOperation({
    summary: 'Upload files',
    description:
      'multipart/form-data with one or more `files` and an optional `folderId`. Images (JPEG, PNG, GIF, WebP, AVIF, HEIC) ' +
      'are converted to WebP, shrunk to fit MEDIA_IMAGE_MAX_SIZE and given a thumbnail. Videos, audio, PDFs and other files are stored as uploaded.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['files'],
      properties: {
        files: { type: 'array', items: { type: 'string', format: 'binary' } },
        folderId: {
          type: 'string',
          description: 'Folder id; empty or `root` for the top level',
          // Without a default, Swagger UI fills in and sends the placeholder "string".
          default: 'root',
        },
      },
    },
  })
  @ApiCreatedResponse({ standardSchema: z.array(fileResponseSchema) })
  @ApiPayloadTooLargeResponse({
    description: 'A file is over MEDIA_MAX_FILE_MB',
    standardSchema: errorResponseSchema,
  })
  async upload(
    @UploadedFiles() uploads: StoredUpload[] | undefined,
    @Body() body: unknown,
    @CurrentUser() user: User,
  ) {
    if (!uploads?.length)
      throw new BadRequestException(
        'Send at least one file in the `files` field',
      );
    // Validated here, not in a pipe: the files are already stored, and must be deleted if the request is refused.
    const fields = uploadBodySchema.safeParse(body ?? {});
    if (!fields.success) {
      await this.disk
        .delete(uploads.map((upload) => upload.key))
        .catch(() => undefined);
      throw new BadRequestException(
        'folderId must be a folder id (UUID) or `root` for the top level',
      );
    }
    return this.files.createFromUploads(
      uploads,
      fields.data.folderId ?? null,
      user.id,
    );
  }

  @Get()
  @ApiOperation({
    summary: 'List files',
    description: 'Newest first. Filter by folder, kind and name.',
  })
  @ApiOkResponse({ standardSchema: filePageResponseSchema })
  list(@Query({ schema: listFilesQuerySchema }) query: ListFilesQuery) {
    return this.files.list(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'A file' })
  @ApiOkResponse({ standardSchema: fileResponseSchema })
  get(@Param('id', { schema: idParamSchema }) id: string) {
    return this.files.get(id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Rename a file or move it to another folder' })
  @ApiOkResponse({ standardSchema: fileResponseSchema })
  update(
    @Param('id', { schema: idParamSchema }) id: string,
    @Body({ schema: updateFileSchema }) body: UpdateFileDto,
  ) {
    return this.files.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Delete a file',
    description: 'Removes it from storage too; its URL stops working.',
  })
  @ApiNoContentResponse({ description: 'Deleted' })
  delete(@Param('id', { schema: idParamSchema }) id: string) {
    return this.files.delete(id);
  }
}
