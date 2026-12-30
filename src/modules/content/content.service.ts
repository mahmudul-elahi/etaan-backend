import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service.js';
import { notFound } from '../../core/store-api/store-error.js';
import { Prisma } from '../../generated/prisma/client.js';
import { CatalogStore } from '../catalog/catalog.store.js';
import { money, type Audience } from '../catalog/product-facts.js';
import { videosById } from '../videos/video-use.js';
import type { Section } from './content.schemas.js';
import { FIXED_SLUGS } from './fixed-pages.js';
import { shopSections, videosIn } from './home-sections.js';
import { MenuService } from './menu.service.js';
import { codeBannerSchema, saleBannerSchema, shownBanner } from './pictures.js';
import { ShopSettingsService } from './shop-settings.service.js';

/** The storefront's menu, home page, text pages, delivery fees and running flash sales. */
@Injectable()
export class ContentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogStore,
    private readonly settings: ShopSettingsService,
    private readonly menu: MenuService,
  ) {}

  async navigation() {
    const [navigation, announcement] = await Promise.all([
      this.menu.navigation(),
      this.settings.find('announcement'),
    ]);
    return { ...navigation, announcement: announcement ?? { messages: [] } };
  }

  async home() {
    return this.shown((await this.settings.find('home')) ?? []);
  }

  /** What /c/men, /c/women and /c/juniors show above their products. */
  async landing(audience: Audience) {
    const landing = await this.settings.find('landing');
    return this.shown(landing?.[audience] ?? []);
  }

  private async shown(sections: Section[]) {
    const [catalog, videos] = await Promise.all([
      this.catalog.read(),
      videosById(this.prisma, videosIn(sections)),
    ]);
    return { sections: shopSections(catalog, sections, videos, new Date()) };
  }

  /** The pages staff added and show; the shop knows the fixed ones. */
  async ownPages() {
    const pages = await this.prisma.contentPage.findMany({
      where: {
        deletedAt: null,
        hidden: false,
        slug: { notIn: [...FIXED_SLUGS] },
      },
      select: { slug: true, title: true },
      orderBy: [{ title: 'asc' }, { slug: 'asc' }],
    });
    return { items: pages };
  }

  async page(slug: string) {
    const page = await this.prisma.contentPage.findFirst({
      where: { slug, deletedAt: null, hidden: false },
    });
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
        banner: shownBanner(saleBannerSchema, sale.banner),
      }));
  }

  /** The pictures of discount codes that work now. Never the code: people get it elsewhere. */
  async activeBanners() {
    const now = new Date();
    const codes = await this.prisma.discount.findMany({
      where: {
        deletedAt: null,
        active: true,
        startsAt: { lte: now },
        OR: [{ endsAt: null }, { endsAt: { gt: now } }],
        banner: { not: Prisma.DbNull },
      },
      include: {
        _count: {
          select: { orders: { where: { status: { not: 'cancelled' } } } },
        },
      },
      orderBy: [{ startsAt: 'desc' }, { id: 'desc' }],
    });
    return codes
      .filter(
        ({ usageLimit, _count }) =>
          usageLimit === null || _count.orders < usageLimit,
      )
      .flatMap(({ id, banner, startsAt, endsAt }) => {
        const shown = shownBanner(codeBannerSchema, banner);
        return shown
          ? {
              id,
              ...shown,
              startsAt: startsAt.toISOString(),
              endsAt: endsAt?.toISOString() ?? null,
            }
          : [];
      });
  }
}
