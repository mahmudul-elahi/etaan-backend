import { Get, Param, Query } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { StoreController } from '../../core/store-api/store-controller.decorator.js';
import { StoreInput } from '../../core/store-api/store-input.pipe.js';
import { productListSchema, type ProductListQuery } from './catalog.schemas.js';
import { CatalogService } from './catalog.service.js';

@StoreController('catalog', 'Catalogue')
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('products')
  @ApiOperation({ summary: 'Products, filtered, sorted and paged' })
  products(@Query(new StoreInput(productListSchema)) query: ProductListQuery) {
    return this.catalog.products(query);
  }

  @Get('collections')
  @ApiOperation({ summary: 'The collections that are switched on, by name' })
  collections() {
    return this.catalog.collections();
  }

  @Get('product-index')
  @ApiOperation({ summary: 'Every product address, with the earlier ones' })
  productIndex() {
    return this.catalog.productIndex();
  }

  @Get('products/:slug')
  @ApiOperation({ summary: 'One product, without price and stock' })
  product(@Param('slug') slug: string) {
    return this.catalog.product(slug);
  }

  @Get('products/:slug/availability')
  @ApiOperation({ summary: 'Price and stock of each colour and size' })
  availability(@Param('slug') slug: string) {
    return this.catalog.availability(slug);
  }

  @Get('products/:slug/related')
  @ApiOperation({ summary: 'Up to 12 similar products' })
  related(@Param('slug') slug: string) {
    return this.catalog.related(slug);
  }

  @Get('size-guides')
  @ApiOperation({ summary: 'The size guides' })
  sizeGuides() {
    return this.catalog.sizeGuides();
  }

  @Get('size-guides/:id')
  @ApiOperation({ summary: 'One size guide, in centimetres' })
  sizeGuide(@Param('id') id: string) {
    return this.catalog.sizeGuide(id);
  }
}
