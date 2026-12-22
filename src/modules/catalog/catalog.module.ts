import { Module } from '@nestjs/common';
import { CatalogController } from './catalog.controller.js';
import { CatalogService } from './catalog.service.js';
import { CatalogStore } from './catalog.store.js';
import { SearchController } from './search.controller.js';

/**
 * The shop's catalogue as customers see it: /store/catalog and /store/search. Staff change it
 * through CatalogAdminModule, which writes through CatalogStore.
 */
@Module({
  controllers: [CatalogController, SearchController],
  providers: [CatalogStore, CatalogService],
  exports: [CatalogStore, CatalogService],
})
export class CatalogModule {}
