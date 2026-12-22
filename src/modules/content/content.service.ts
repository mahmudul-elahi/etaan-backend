import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service.js';
import { notFound } from '../../core/store-api/store-error.js';
import { CatalogStore } from '../catalog/catalog.store.js';
import type { Catalog } from '../catalog/catalog.types.js';
import { categoryTile } from '../catalog/category-tree.js';
import { money, type Audience } from '../catalog/product-facts.js';
import type { Section } from './content.schemas.js';
import { navigationOf } from './navigation.js';
import { ShopSettingsService } from './shop-settings.service.js';

/** The storefront's menu, home page, text pages, delivery fees and running flash sales. */
@Injectable()
export class ContentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogStore,
    private readonly settings: ShopSettingsService,
  ) {}

  async navigation() {
    const [catalog, menu, announcement] = await Promise.all([
      this.catalog.read(),
      this.settings.find('menu'),
      this.settings.find('announcement'),
    ]);
    return {
      audiences: navigationOf(catalog, menu, new Date()),
      announcement: announcement ?? { messages: [] },
    };
  }

  async home() {
    const [catalog, sections] = await Promise.all([
      this.catalog.read(),
      this.settings.find('home'),
    ]);
    return { sections: withTiles(catalog, sections ?? []) };
  }

  /** What /c/men, /c/women and /c/juniors show above their products. */
  async landing(audience: Audience) {
    const [catalog, landing] = await Promise.all([
      this.catalog.read(),
      this.settings.find('landing'),
    ]);
    return { sections: withTiles(catalog, landing?.[audience] ?? []) };
  }

  async page(slug: string) {
    const page = await this.prisma.contentPage.findUnique({ where: { slug } });
    if (!page) throw notFound('Page not found.');
    return {
      slug: page.slug,
      title: page.title,
      description: page.description,
      updatedAt: page.updatedAt.toISOString(),
      blocks: page.blocks,
      ...(page.faq !== null && { faq: page.faq }),
    };
  }

  async delivery() {
    // Never made up: a wrong fee is worse than none.
    const { zones, freeShippingThreshold } =
      await this.settings.get('delivery');
    return {
      zones: zones.map((zone) => ({ ...zone, fee: money(zone.fee) })),
      freeShippingThreshold: money(freeShippingThreshold),
    };
  }

  async activeFlashSales() {
    const { sales, active } = await this.catalog.read();
    const now = new Date();
    return sales
      .filter((sale) => sale.startsAt <= now && now < sale.endsAt)
      .map((sale) => ({
        id: sale.id,
        title: sale.title,
        startsAt: sale.startsAt.toISOString(),
        endsAt: sale.endsAt.toISOString(),
        // In catalogue order, and only what the shop shows.
        productIds: active
          .map((product) => product.id)
          .filter((id) => sale.items.some((item) => item.productId === id)),
        href: sale.href,
      }));
  }
}

/** Tile grids name categories; the shop gets a title, a link and a picture for each. */
const withTiles = (catalog: Catalog, sections: Section[]) =>
  sections.map((section) => {
    if (section.type !== 'tileGrid') return section;
    const { categories, ...grid } = section;
    const now = new Date();
    return {
      ...grid,
      tiles: categories.flatMap((path) => categoryTile(catalog, path, now)),
    };
  });
