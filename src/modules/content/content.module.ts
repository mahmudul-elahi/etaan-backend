import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { StaffModule } from '../staff/staff.module.js';
import { StorefrontCacheModule } from '../storefront-cache/storefront-cache.module.js';
import { ContentController } from './content.controller.js';
import { ContentService } from './content.service.js';
import { NewsletterService } from './newsletter.service.js';
import { PageSeoController } from './page-seo.controller.js';
import { PageSeoService } from './page-seo.service.js';
import { ShopSettingsService } from './shop-settings.service.js';

/**
 * The storefront's menu, home page, text pages and their search texts, delivery fees, flash sales
 * and newsletter. ShopSettingsService gives other features the shop's fees and rules.
 */
@Module({
  imports: [CatalogModule, StaffModule, StorefrontCacheModule],
  controllers: [ContentController, PageSeoController],
  providers: [
    ContentService,
    NewsletterService,
    PageSeoService,
    ShopSettingsService,
  ],
  exports: [ShopSettingsService],
})
export class ContentModule {}
