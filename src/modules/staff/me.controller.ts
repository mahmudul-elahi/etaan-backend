import { Body, Get, HttpCode, Patch, Post, Put } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { ApiOperation } from '@nestjs/swagger';
import { oneAtATime } from '../../core/database/one-at-a-time.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { StoreController } from '../../core/store-api/store-controller.decorator.js';
import {
  conflict,
  rateLimited,
  refused,
} from '../../core/store-api/store-error.js';
import { StoreInput } from '../../core/store-api/store-input.pipe.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { StaffTheme } from '../../generated/prisma/enums.js';
import { AuditService } from './audit.service.js';
import { staffEntity, toProfile } from './staff-profile.js';
import { CurrentStaff, StaffCan, type SignedInStaff } from './staff.guard.js';
import {
  ownNameSchema,
  ownPasswordSchema,
  staffPreferencesSchema,
  type OwnPassword,
} from './staff.schemas.js';
import {
  isWithinLimits,
  withChanges,
  workspaceOf,
  workspaceSchema,
  type WorkspaceChange,
} from './workspace.js';

const PASSWORD_TRIES = 5;
const PASSWORD_WINDOW = 15 * 60_000;

/** What everyone may do with their own account, whatever their role. */
@StaffCan()
@StoreController('admin/me', 'My staff account')
export class MeController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly passwords: PasswordHasher,
    private readonly audit: AuditService,
  ) {}

  @Patch()
  @ApiOperation({ summary: 'Change your name' })
  async rename(
    @CurrentStaff() me: SignedInStaff,
    @Body(new StoreInput(ownNameSchema)) { name }: { name: string },
  ) {
    const saved = await this.prisma.$transaction(async (tx) => {
      const staff = await tx.staff.update({
        where: { id: me.staff.id },
        data: { name, version: { increment: 1 } },
      });
      await this.audit.write(tx, me, {
        action: 'updated',
        entity: staffEntity(staff),
        changes: [{ field: 'name', before: null, after: null }],
      });
      return staff;
    });
    return { staff: toProfile(saved, accessOf(me)) };
  }

  @Patch('preferences')
  @ApiOperation({ summary: "Save the staff member's theme" })
  async preferences(
    @CurrentStaff() me: SignedInStaff,
    @Body(new StoreInput(staffPreferencesSchema)) body: { theme: StaffTheme },
  ) {
    const saved = await this.prisma.staff.update({
      where: { id: me.staff.id },
      data: { theme: body.theme },
    });
    return { staff: toProfile(saved, accessOf(me)) };
  }

  @Post('password')
  @HttpCode(204)
  @ApiOperation({ summary: 'A new password; ends all other sign-ins' })
  async password(
    @CurrentStaff() me: SignedInStaff,
    @Body(new StoreInput(ownPasswordSchema)) body: OwnPassword,
  ) {
    const { id, passwordHash } = me.staff;
    const key = `store:staff-password:${id}`;
    if ((await this.redis.increment(key, PASSWORD_WINDOW)) > PASSWORD_TRIES)
      throw rateLimited(PASSWORD_WINDOW / 1000);
    if (!(await this.passwords.verify(body.current, passwordHash ?? undefined)))
      throw refused('PASSWORD_WRONG', 'The current password is not correct.');
    if (body.password === body.current)
      throw refused('PASSWORD_SAME', 'Choose another password.');
    const next = await this.passwords.hash(body.password);
    await this.prisma.$transaction(async (tx) => {
      await tx.staff.update({
        where: { id },
        data: {
          passwordHash: next,
          sessions: { deleteMany: { id: { not: me.sessionId } } },
        },
      });
      await this.audit.write(tx, me, {
        action: 'changedPassword',
        entity: staffEntity(me.staff),
      });
    });
    await this.redis.del(key);
  }

  @Get('sessions')
  @ApiOperation({ summary: 'Where you are signed in, this one first' })
  async sessions(@CurrentStaff() me: SignedInStaff) {
    const sessions = await this.prisma.authSession.findMany({
      where: { staffId: me.staff.id, endsAt: { gt: new Date() } },
      orderBy: { lastSeenAt: 'desc' },
    });
    const items = sessions.map(({ id, device, lastSeenAt }) => ({
      id,
      device: device || 'Browser',
      lastSeenAt: lastSeenAt.toISOString(),
      current: id === me.sessionId,
    }));
    return {
      items: items.toSorted((a, b) => Number(b.current) - Number(a.current)),
    };
  }

  @Post('sessions/sign-out-others')
  @HttpCode(204)
  @ApiOperation({ summary: 'End every other sign-in' })
  async signOutOthers(@CurrentStaff() me: SignedInStaff) {
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.authSession.deleteMany({
        where: { staffId: me.staff.id, id: { not: me.sessionId } },
      });
      if (count > 0)
        await this.audit.write(tx, me, {
          action: 'signedOut',
          entity: staffEntity(me.staff),
        });
    });
  }

  @Get('workspace')
  @ApiOperation({ summary: 'Your favourites, hidden menu entries and views' })
  workspace(@CurrentStaff() { staff }: SignedInStaff) {
    return workspaceOf(staff.workspace);
  }

  /** Not in the audit log: it changes nothing for anyone else. */
  @Put('workspace')
  @ApiOperation({ summary: 'Save the parts that changed' })
  saveWorkspace(
    @CurrentStaff() { staff }: SignedInStaff,
    @Body(new StoreInput(workspaceSchema)) change: WorkspaceChange,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await oneAtATime(tx, `workspace:${staff.id}`);
      const { workspace } = await tx.staff.findUniqueOrThrow({
        where: { id: staff.id },
        select: { workspace: true },
      });
      const next = withChanges(workspaceOf(workspace), change);
      if (!isWithinLimits(next))
        throw conflict('WORKSPACE_FULL', 'Remove one first.');
      await tx.staff.update({
        where: { id: staff.id },
        data: { workspace: next as unknown as Prisma.InputJsonObject },
      });
      return next;
    });
  }
}

const accessOf = ({ permissions, roleName }: SignedInStaff) => ({
  permissions,
  roleName: roleName ?? null,
});
