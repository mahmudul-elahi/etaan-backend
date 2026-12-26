import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { MediaStorageModule } from '../media/media-storage.js';
import { MediaModule } from '../media/media.module.js';
import { StaffModule } from '../staff/staff.module.js';
import { AdminCategoriesController } from './admin-categories.controller.js';
import { AdminCategoriesService } from './admin-categories.service.js';
import { AdminProductsController } from './admin-products.controller.js';
import { AdminProductsService } from './admin-products.service.js';
import { CollectionsController } from './collections.controller.js';
import { CollectionsService } from './collections.service.js';
import { PhotoUploadsService } from './photo-uploads.service.js';
import { PhotoLibraryController } from './photo-library.controller.js';
import { PhotoLibraryService } from './photo-library.service.js';
import { PhotosController } from './photos.controller.js';
import { ProductChangesService } from './product-changes.service.js';
import { ProductEditorService } from './product-editor.service.js';
import { ProductImportService } from './product-import.service.js';
import { ProductToolsController } from './product-tools.controller.js';
import { ProductToolsService } from './product-tools.service.js';

/** What staff do with the catalogue: /api/admin products, collections, categories and photos. */
@Module({
  imports: [CatalogModule, StaffModule, MediaStorageModule, MediaModule],
  controllers: [
    // First: its fixed addresses come before `admin/products/:id`.
    ProductToolsController,
    AdminProductsController,
    CollectionsController,
    AdminCategoriesController,
    PhotosController,
    PhotoLibraryController,
  ],
  providers: [
    AdminProductsService,
    ProductChangesService,
    ProductEditorService,
    ProductImportService,
    ProductToolsService,
    CollectionsService,
    AdminCategoriesService,
    PhotoUploadsService,
    PhotoLibraryService,
  ],
  exports: [ProductEditorService],
})
export class CatalogAdminModule {}
