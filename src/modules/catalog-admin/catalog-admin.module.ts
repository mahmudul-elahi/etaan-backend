import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { MediaStorageModule } from '../media/media-storage.js';
import { StaffModule } from '../staff/staff.module.js';
import { StorefrontCacheModule } from '../storefront-cache/storefront-cache.module.js';
import { AdminCategoriesController } from './admin-categories.controller.js';
import { AdminCategoriesService } from './admin-categories.service.js';
import { AdminProductsController } from './admin-products.controller.js';
import { AdminProductsService } from './admin-products.service.js';
import { PhotoUploadsService } from './photo-uploads.service.js';
import { PhotosController } from './photos.controller.js';
import { ProductEditorService } from './product-editor.service.js';

/** What staff do with the catalogue: /store/admin products, categories and photos. */
@Module({
  imports: [
    CatalogModule,
    StaffModule,
    StorefrontCacheModule,
    MediaStorageModule,
  ],
  controllers: [
    AdminProductsController,
    AdminCategoriesController,
    PhotosController,
  ],
  providers: [
    AdminProductsService,
    ProductEditorService,
    AdminCategoriesService,
    PhotoUploadsService,
  ],
})
export class CatalogAdminModule {}
