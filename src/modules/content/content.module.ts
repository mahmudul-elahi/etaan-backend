import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { StaffModule } from '../staff/staff.module.js';
import { AdminContentController } from './admin-content.controller.js';
import { AdminSettingsController } from './admin-settings.controller.js';
import { AdminSettingsService } from './admin-settings.service.js';
import { ContentController } from './content.controller.js';
import { ContentService } from './content.service.js';
import { HomeEditorService } from './home-editor.service.js';
import { MenuService } from './menu.service.js';
import { NewsletterService } from './newsletter.service.js';
import { PageSeoController } from './page-seo.controller.js';
import { PageSeoService } from './page-seo.service.js';
import { PagesService } from './pages.service.js';
import { ShopSettingsService } from './shop-settings.service.js';
import { SizeGuidesService } from './size-guides.service.js';

/**
 * The storefront's menu, home page, text pages and their search texts, size guides, delivery fees
 * and newsletter, and how staff edit them: /api/admin/content and /api/admin/settings. ShopSettingsService gives other features the shop's fees and rules.
 */
@Module({
  imports: [CatalogModule, StaffModule],
  controllers: [
    AdminContentController,
    ContentController,
    PageSeoController,
    AdminSettingsController,
  ],
  providers: [
    AdminSettingsService,
    ContentService,
    HomeEditorService,
    MenuService,
    NewsletterService,
    PageSeoService,
    PagesService,
    ShopSettingsService,
    SizeGuidesService,
  ],
  exports: [ShopSettingsService],
})
export class ContentModule {}
