import { Body, Get, Param, Put } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { StoreController } from '../../core/store-api/store-controller.decorator.js';
import { StoreInput } from '../../core/store-api/store-input.pipe.js';
import {
  CurrentStaff,
  StaffCan,
  type SignedInStaff,
} from '../staff/staff.guard.js';
import { pageSeoSchema, type PageSeoInput } from './content.schemas.js';
import { PageSeoService } from './page-seo.service.js';

@StoreController('', 'Page SEO')
export class PageSeoController {
  constructor(private readonly pages: PageSeoService) {}

  @Get('content/page-seo')
  @ApiOperation({ summary: 'Search texts of the pages that have their own' })
  published() {
    return this.pages.published();
  }

  @Get('admin/seo/pages')
  @StaffCan('seo.view')
  @ApiOperation({ summary: 'Every page whose search texts staff can set' })
  list() {
    return this.pages.list();
  }

  @Get('admin/seo/pages/:type/:id')
  @StaffCan('seo.view')
  @ApiOperation({ summary: "One page's search texts" })
  get(@Param('type') type: string, @Param('id') id: string) {
    return this.pages.get(type, id);
  }

  @Put('admin/seo/pages/:type/:id')
  @StaffCan('seo.edit')
  @ApiOperation({ summary: "Save a page's search texts" })
  save(
    @Param('type') type: string,
    @Param('id') id: string,
    @Body(new StoreInput(pageSeoSchema)) body: PageSeoInput,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.pages.save(type, id, body, staff);
  }
}
