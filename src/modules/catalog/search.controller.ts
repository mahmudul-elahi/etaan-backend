import { Get, Query } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { LimitBrowsers, LIMITS } from '../../core/store-api/browser-limits.js';
import { StoreController } from '../../core/store-api/store-controller.decorator.js';
import { StoreInput } from '../../core/store-api/store-input.pipe.js';
import {
  searchSchema,
  suggestSchema,
  type SearchQuery,
} from './catalog.schemas.js';
import { CatalogService } from './catalog.service.js';

@StoreController('search', 'Search')
export class SearchController {
  constructor(private readonly catalog: CatalogService) {}

  @Get()
  @LimitBrowsers(LIMITS.search)
  @ApiOperation({ summary: 'Products that match a text' })
  search(@Query(new StoreInput(searchSchema)) query: SearchQuery) {
    return this.catalog.search(query);
  }

  @Get('suggest')
  @LimitBrowsers(LIMITS.search)
  @ApiOperation({ summary: 'Products and categories while typing' })
  suggest(@Query(new StoreInput(suggestSchema)) query: { q: string }) {
    return this.catalog.suggest(query.q);
  }
}
