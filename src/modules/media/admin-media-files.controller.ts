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
import { InjectDisk, type StorageDisk } from '@nestjs/storage';
import {
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
} from '@nestjs/swagger';
import { z } from 'zod';
import { AdminController } from '../../core/decorators/admin-controller.decorator.js';
import { errorResponseSchema } from '../../core/schemas/error.schema.js';
import type { User } from '../users/user.types.js';
import type { ChecksummedUpload } from './checksum-upload.js';
import {
  bulkDeleteSchema,
  bulkMoveSchema,
  deleteFileQuerySchema,
  fileDetailResponseSchema,
  filePageResponseSchema,
  fileResponseSchema,
  idParamSchema,
  listFilesQuerySchema,
  statsResponseSchema,
  updateFileSchema,
  uploadBodySchema,
  uploadResponseSchema,
  type BulkDeleteDto,
  type BulkMoveDto,
  type DeleteFileQuery,
  type ListFilesQuery,
  type UpdateFileDto,
} from './dto/media.schemas.js';
import { MediaFilesService } from './media-files.service.js';
import { MEDIA_DISK } from './media-storage.js';

const inUseResponse = ApiConflictResponse({
  description: 'A file is in use; send force to delete anyway',
  standardSchema: errorResponseSchema,
});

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
      'are converted to WebP, shrunk to fit MEDIA_IMAGE_MAX_SIZE and given a thumbnail. Videos get a poster and are ' +
      'compressed in the background (status PROCESSING until done). A file already in the library is not stored again: ' +
      'the existing one comes back with `duplicate: true`.',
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
  @ApiCreatedResponse({ standardSchema: uploadResponseSchema })
  @ApiPayloadTooLargeResponse({
    description: 'A file is over MEDIA_MAX_FILE_MB',
    standardSchema: errorResponseSchema,
  })
  async upload(
    @UploadedFiles() uploads: ChecksummedUpload[] | undefined,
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
    description:
      'Filter by folder, kind, status and name or alt text; sort by date, name or size.',
  })
  @ApiOkResponse({ standardSchema: filePageResponseSchema })
  list(@Query({ schema: listFilesQuerySchema }) query: ListFilesQuery) {
    return this.files.list(query);
  }

  @Get('stats')
  @ApiOperation({
    summary: 'Library totals',
    description: 'Files and bytes by kind, and the bytes optimizing saved.',
  })
  @ApiOkResponse({ standardSchema: statsResponseSchema })
  stats() {
    return this.files.stats();
  }

  @Post('bulk-move')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Move many files into a folder',
    description: 'All or nothing: fails if any file is missing.',
  })
  @ApiOkResponse({ standardSchema: z.object({ moved: z.number().int() }) })
  bulkMove(@Body({ schema: bulkMoveSchema }) body: BulkMoveDto) {
    return this.files.move(body.ids, body.folderId);
  }

  @Post('bulk-delete')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Delete many files',
    description:
      'All or nothing: fails if any file is missing, or in use without force.',
  })
  @ApiOkResponse({ standardSchema: z.object({ deleted: z.number().int() }) })
  @inUseResponse
  bulkDelete(@Body({ schema: bulkDeleteSchema }) body: BulkDeleteDto) {
    return this.files.delete(body.ids, { force: body.force });
  }

  @Get(':id')
  @ApiOperation({ summary: 'A file, with where it is used' })
  @ApiOkResponse({ standardSchema: fileDetailResponseSchema })
  get(@Param('id', { schema: idParamSchema }) id: string) {
    return this.files.get(id);
  }

  @Patch(':id')
  @ApiOperation({
    summary:
      'Rename a file, set its alt text or caption, or move it to another folder',
  })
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
    description:
      'Removes it from storage too; its URL stops working. A file in use needs force=true.',
  })
  @inUseResponse
  async delete(
    @Param('id', { schema: idParamSchema }) id: string,
    @Query({ schema: deleteFileQuerySchema }) query: DeleteFileQuery,
  ) {
    await this.files.delete([id], query);
  }
}
