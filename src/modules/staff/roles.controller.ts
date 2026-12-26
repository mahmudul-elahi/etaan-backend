import { Body, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { Repeatable } from '../../core/store-api/repeatable.decorator.js';
import { StoreController } from '../../core/store-api/store-controller.decorator.js';
import { StoreInput } from '../../core/store-api/store-input.pipe.js';
import { RolesService } from './roles.service.js';
import { CurrentStaff, StaffCan, type SignedInStaff } from './staff.guard.js';
import {
  roleCreateSchema,
  roleUpdateSchema,
  type RoleCreate,
  type RoleUpdate,
} from './staff.schemas.js';

@StoreController('admin/roles', 'Staff roles')
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  @Get()
  @StaffCan('staff.view')
  @ApiOperation({ summary: 'The built-in roles, then the own ones by name' })
  list() {
    return this.roles.list();
  }

  @Get(':id')
  @StaffCan('staff.view')
  @ApiOperation({ summary: 'One role' })
  one(@Param('id') id: string) {
    return this.roles.one(id);
  }

  @Post()
  @StaffCan('staff.create')
  @Repeatable()
  @ApiOperation({ summary: 'Make a role: a copy of another one' })
  create(
    @Body(new StoreInput(roleCreateSchema)) body: RoleCreate,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.roles.create(body, staff);
  }

  @Patch(':id')
  @StaffCan('staff.edit')
  @ApiOperation({ summary: 'Change an own role; counts from the next request' })
  update(
    @Param('id') id: string,
    @Body(new StoreInput(roleUpdateSchema)) body: RoleUpdate,
    @CurrentStaff() staff: SignedInStaff,
  ) {
    return this.roles.update(id, body, staff);
  }
}
