import { Body, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { versionSchema } from '../../core/store-api/fields.js';
import { Repeatable } from '../../core/store-api/repeatable.decorator.js';
import { StoreController } from '../../core/store-api/store-controller.decorator.js';
import { StoreInput } from '../../core/store-api/store-input.pipe.js';
import {
  CurrentStaff,
  StaffCan,
  type SignedInStaff,
} from '../staff/staff.guard.js';
import {
  announcementSchema,
  homeSchema,
  menuPartSchema,
  pageCreateSchema,
  pageSchema,
  sizeGuideCreateSchema,
  sizeGuideSchema,
  type AnnouncementInput,
  type HomeInput,
  type MenuInput,
  type PageCreate,
  type PageInput,
  type SizeGuideCreate,
  type SizeGuideInput,
} from './content-admin.schemas.js';
import { HomeEditorService } from './home-editor.service.js';
import { MenuService } from './menu.service.js';
import { PagesService } from './pages.service.js';
import { SizeGuidesService } from './size-guides.service.js';

@StoreController('admin/content', 'Staff content')
export class AdminContentController {
  constructor(
    private readonly editor: HomeEditorService,
    private readonly pages: PagesService,
    private readonly guides: SizeGuidesService,
    private readonly menu: MenuService,
  ) {}

  @Get('home')
  @StaffCan('content.view')
  @ApiOperation({ summary: 'The home page, hidden sections too' })
  home() {
    return this.editor.home();
  }

  @Put('home')
  @StaffCan('content.edit')
  @ApiOperation({ summary: 'Save the whole home page, in order' })
  saveHome(
    @Body(new StoreInput(homeSchema)) body: HomeInput,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.editor.saveHome(body, staff);
  }

  @Get('announcement')
  @StaffCan('content.view')
  @ApiOperation({ summary: 'The bar above the menu' })
  announcement() {
    return this.editor.announcement();
  }

  @Put('announcement')
  @StaffCan('content.edit')
  @ApiOperation({ summary: 'Save the bar above the menu' })
  saveAnnouncement(
    @Body(new StoreInput(announcementSchema)) body: AnnouncementInput,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.editor.saveAnnouncement(body, staff);
  }

  @Get('pages')
  @StaffCan('content.view')
  @ApiOperation({ summary: 'Text pages, the fixed ones first' })
  listPages() {
    return this.pages.list();
  }

  @Post('pages')
  @StaffCan('content.create')
  @Repeatable()
  @ApiOperation({ summary: 'Add a page; it starts hidden' })
  createPage(
    @Body(new StoreInput(pageCreateSchema)) body: PageCreate,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.pages.create(body, staff);
  }

  @Get('pages/:slug')
  @StaffCan('content.view')
  @ApiOperation({ summary: 'One text page' })
  page(@Param('slug') slug: string) {
    return this.pages.one(slug);
  }

  @Put('pages/:slug')
  @StaffCan('content.edit')
  @ApiOperation({ summary: 'Save a text page' })
  savePage(
    @Param('slug') slug: string,
    @Body(new StoreInput(pageSchema)) body: PageInput,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.pages.save(slug, body, staff);
  }

  @Get('size-guides')
  @StaffCan('content.view')
  @ApiOperation({ summary: 'Size guides' })
  listGuides() {
    return this.guides.list();
  }

  @Post('size-guides')
  @StaffCan('content.create')
  @Repeatable()
  @ApiOperation({ summary: 'Add a size guide, made from another one' })
  createGuide(
    @Body(new StoreInput(sizeGuideCreateSchema)) body: SizeGuideCreate,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.guides.create(body, staff);
  }

  @Get('size-guides/:id')
  @StaffCan('content.view')
  @ApiOperation({ summary: 'One size guide' })
  guide(@Param('id') id: string) {
    return this.guides.one(id);
  }

  @Put('size-guides/:id')
  @StaffCan('content.edit')
  @ApiOperation({ summary: 'Save a size guide and where it is shown' })
  saveGuide(
    @Param('id') id: string,
    @Body(new StoreInput(sizeGuideSchema)) body: SizeGuideInput,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.guides.save(id, body, staff);
  }

  @Get('menu')
  @StaffCan('content.view')
  @ApiOperation({ summary: 'The menu of each audience, and the footer' })
  menuParts() {
    return this.menu.all();
  }

  @Put('menu/:part')
  @StaffCan('content.edit')
  @ApiOperation({ summary: 'Save one part of the menu' })
  saveMenu(
    @Param('part') part: string,
    @Body(new StoreInput(menuPartSchema)) body: MenuInput,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.menu.save(part, body, staff);
  }

  @Post('menu/:part/back')
  @HttpCode(200)
  @StaffCan('content.edit')
  @ApiOperation({ summary: 'Take the last save back' })
  menuBack(
    @Param('part') part: string,
    @Body(new StoreInput(versionSchema)) { version }: { version: number },
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.menu.back(part, version, staff);
  }
}
