import { Body, Get, HttpCode, Param, Post, Res } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import type { Response } from 'express';
import { LimitBrowsers, LIMITS } from '../../core/store-api/browser-limits.js';
import { StoreController } from '../../core/store-api/store-controller.decorator.js';
import { isCategoryPath } from '../../core/store-api/slug.js';
import { notFound } from '../../core/store-api/store-error.js';
import { StoreInput } from '../../core/store-api/store-input.pipe.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { isAudience } from '../catalog/product-facts.js';
import { newsletterSchema } from './content.schemas.js';
import { ContentService } from './content.service.js';
import { NewsletterService } from './newsletter.service.js';

@StoreController('', 'Content')
export class ContentController {
  constructor(
    private readonly content: ContentService,
    private readonly catalog: CatalogService,
    private readonly newsletter: NewsletterService,
  ) {}

  @Get('content/navigation')
  @ApiOperation({ summary: 'The menu and the announcement bar' })
  navigation() {
    return this.content.navigation();
  }

  @Get('content/home')
  @ApiOperation({ summary: 'The sections of the home page' })
  home() {
    return this.content.home();
  }

  @Get('content/pages')
  @ApiOperation({ summary: 'The pages staff added, beside the fixed ones' })
  pages() {
    return this.content.ownPages();
  }

  @Get('content/pages/:slug')
  @ApiOperation({ summary: 'A text page (about, privacy, faq…)' })
  page(@Param('slug') slug: string) {
    return this.content.page(slug);
  }

  // Here and not in CatalogController: the three audience pages carry content as well.
  @Get('catalog/categories')
  @ApiOperation({ summary: 'The category tree' })
  categories() {
    return this.catalog.tree();
  }

  @Get('catalog/categories/*path')
  @ApiOperation({ summary: 'One category: text, children and filters' })
  async category(@Param('path') segments: string[]) {
    const path = segments.join('/');
    if (!isCategoryPath(path)) throw notFound('Category not found.');
    const category = await this.catalog.category(path);
    return isAudience(path)
      ? { ...category, content: await this.content.landing(path) }
      : category;
  }

  // Asked before a page is served, so an unknown address gets a real 404 and an old one a redirect.
  // The answer is a status and has no envelope.
  @Get('catalog-exists/:kind/*path')
  @ApiOperation({
    summary: 'Is there a page /c/… or /p/…? 204, 404, or where it moved to',
  })
  async exists(
    @Param('kind') kind: string,
    @Param('path') segments: string[],
    @Res() response: Response,
  ) {
    const found = await this.catalog.pageAt(kind, segments.join('/'));
    if (typeof found === 'string') response.json({ redirectTo: found });
    else response.status(found ? 204 : 404).end();
  }

  @Get('promotions/flash-sales/active')
  @ApiOperation({ summary: 'Flash sales running now' })
  flashSales() {
    return this.content.activeFlashSales();
  }

  @Get('promotions/banners/active')
  @ApiOperation({ summary: 'Pictures of the discount codes that work now' })
  banners() {
    return this.content.activeBanners();
  }

  @Get('time')
  @ApiOperation({ summary: "The server's clock, for countdowns" })
  time() {
    return { now: new Date().toISOString() };
  }

  @Get('delivery/zones')
  @ApiOperation({ summary: 'Delivery fees and times' })
  delivery() {
    return this.content.delivery();
  }

  @Post('newsletter/subscribe')
  @LimitBrowsers(LIMITS.newsletter)
  @HttpCode(204)
  @ApiOperation({
    summary: 'Ask for the newsletter; the answer never tells who already had',
  })
  async subscribe(
    @Body(new StoreInput(newsletterSchema)) body: { email: string },
  ) {
    await this.newsletter.subscribe(body.email);
  }
}
