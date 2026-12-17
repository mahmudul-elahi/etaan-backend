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
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
} from '@nestjs/swagger';
import { z } from 'zod';
import { AdminController } from '../../core/decorators/admin-controller.decorator.js';
import { errorResponseSchema } from '../../core/schemas/error.schema.js';
import {
  createFolderSchema,
  folderDetailResponseSchema,
  folderResponseSchema,
  idParamSchema,
  listFoldersQuerySchema,
  updateFolderSchema,
  type CreateFolderDto,
  type ListFoldersQuery,
  type UpdateFolderDto,
} from './dto/media.schemas.js';
import { MediaFoldersService } from './media-folders.service.js';

@AdminController('media/folders', 'Media')
@ApiNotFoundResponse({
  description: 'Folder not found',
  standardSchema: errorResponseSchema,
})
export class AdminMediaFoldersController {
  constructor(private readonly folders: MediaFoldersService) {}

  @Get()
  @ApiOperation({
    summary: 'List the folders inside a folder',
    description:
      'With file and subfolder counts. `parentId=root` (the default) for the top level.',
  })
  @ApiOkResponse({ standardSchema: z.array(folderResponseSchema) })
  list(@Query({ schema: listFoldersQuerySchema }) query: ListFoldersQuery) {
    return this.folders.list(query.parentId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'A folder, with its breadcrumb path' })
  @ApiOkResponse({ standardSchema: folderDetailResponseSchema })
  get(@Param('id', { schema: idParamSchema }) id: string) {
    return this.folders.get(id);
  }

  @Post()
  @ApiOperation({ summary: 'Create a folder' })
  @ApiCreatedResponse({ standardSchema: folderResponseSchema })
  @ApiConflictResponse({
    description: 'A folder with that name already exists there',
    standardSchema: errorResponseSchema,
  })
  create(@Body({ schema: createFolderSchema }) body: CreateFolderDto) {
    return this.folders.create(body);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Rename or move a folder' })
  @ApiOkResponse({ standardSchema: folderResponseSchema })
  @ApiConflictResponse({
    description: 'A folder with that name already exists there',
    standardSchema: errorResponseSchema,
  })
  update(
    @Param('id', { schema: idParamSchema }) id: string,
    @Body({ schema: updateFolderSchema }) body: UpdateFolderDto,
  ) {
    return this.folders.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete an empty folder' })
  @ApiNoContentResponse({ description: 'Deleted' })
  @ApiConflictResponse({
    description: 'The folder still has files or folders',
    standardSchema: errorResponseSchema,
  })
  delete(@Param('id', { schema: idParamSchema }) id: string) {
    return this.folders.delete(id);
  }
}
