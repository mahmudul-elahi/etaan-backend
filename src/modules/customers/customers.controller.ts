import {
  Body,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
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
import { CustomerPrivacyService } from './customer-privacy.service.js';
import {
  blockSchema,
  customerCreateSchema,
  customerExportSchema,
  customerListSchema,
  customerNoteSchema,
  customerUpdateSchema,
  joinPreviewSchema,
  joinSchema,
  type Block,
  type CustomerCreate,
  type CustomerFilters,
  type CustomerList,
  type CustomerUpdate,
  type Join,
} from './customer.schemas.js';
import { CustomersAdminService } from './customers-admin.service.js';

@StoreController('admin/customers', 'Staff customers')
export class CustomersController {
  constructor(
    private readonly customers: CustomersAdminService,
    private readonly privacy: CustomerPrivacyService,
  ) {}

  @Get()
  @StaffCan('customers.view')
  @ApiOperation({ summary: 'Customers, the last order first' })
  list(@Query(new StoreInput(customerListSchema)) query: CustomerList) {
    return this.customers.list(query);
  }

  @Get('export')
  @StaffCan('customers.export')
  @ApiOperation({ summary: 'The filtered list with emails, for a file' })
  export(
    @Query(new StoreInput(customerExportSchema)) query: CustomerFilters,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.customers.export(query, staff);
  }

  @Post()
  @StaffCan('customers.create')
  @Repeatable()
  @ApiOperation({ summary: 'Add a customer who has not ordered yet' })
  create(
    @Body(new StoreInput(customerCreateSchema)) body: CustomerCreate,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.customers.create(body, staff);
  }

  @Get(':id')
  @StaffCan('customers.view')
  @ApiOperation({ summary: 'One customer' })
  one(@Param('id') id: string, @CurrentStaff() staff: SignedInStaff) {
    return this.customers.one(id, staff);
  }

  @Patch(':id')
  @StaffCan('customers.edit')
  @ApiOperation({ summary: 'Save name, email and tags' })
  update(
    @Param('id') id: string,
    @Body(new StoreInput(customerUpdateSchema)) body: CustomerUpdate,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.customers.update(id, body, staff);
  }

  @Post(':id/block')
  @HttpCode(200)
  @StaffCan('customers.block')
  @ApiOperation({ summary: 'Take no more orders from this number, or again' })
  block(
    @Param('id') id: string,
    @Body(new StoreInput(blockSchema)) body: Block,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.customers.block(id, body, staff);
  }

  @Post(':id/notes')
  @HttpCode(200)
  @StaffCan('customers.edit')
  @ApiOperation({ summary: 'Write a note' })
  addNote(
    @Param('id') id: string,
    @Body(new StoreInput(customerNoteSchema)) { text }: { text: string },
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.customers.addNote(id, text, staff);
  }

  @Patch(':id/notes/:noteId')
  @HttpCode(204)
  @StaffCan('customers.edit')
  @ApiOperation({ summary: 'Change your own note' })
  async changeNote(
    @Param('id') id: string,
    @Param('noteId') noteId: string,
    @Body(new StoreInput(customerNoteSchema)) { text }: { text: string },
    @CurrentStaff() staff: SignedInStaff,
  ) {
    await this.customers.changeNote(id, noteId, text, staff);
  }

  @Delete(':id/notes/:noteId')
  @HttpCode(204)
  @StaffCan('customers.edit')
  @ApiOperation({ summary: 'Delete your own note' })
  async deleteNote(
    @Param('id') id: string,
    @Param('noteId') noteId: string,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    await this.customers.changeNote(id, noteId, null, staff);
  }

  @Post(':id/erase')
  @HttpCode(204)
  @StaffCan('customers.delete')
  @Repeatable()
  @ApiOperation({ summary: "Erase a customer's personal data for good" })
  async erase(
    @Param('id') id: string,
    @Body(new StoreInput(versionSchema)) { version }: { version: number },
    @CurrentStaff() staff: SignedInStaff,
  ) {
    await this.privacy.erase(id, version, staff);
  }

  @Post(':id/join/preview')
  @HttpCode(200)
  @StaffCan('customers.delete')
  @ApiOperation({ summary: 'The other record of the same person' })
  joinPreview(
    @Param('id') id: string,
    @Body(new StoreInput(joinPreviewSchema)) { phone }: { phone: string },
  ) {
    return this.privacy.joinPreview(id, phone);
  }

  @Post(':id/join')
  @HttpCode(200)
  @StaffCan('customers.delete')
  @Repeatable()
  @ApiOperation({ summary: 'Make one customer of two' })
  join(
    @Param('id') id: string,
    @Body(new StoreInput(joinSchema)) body: Join,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.privacy.join(id, body, staff);
  }
}
