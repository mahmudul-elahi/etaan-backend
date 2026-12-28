import { createHash, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { MfaService, PasswordHasher } from '@nestjs/authentication';
import { ConfigService } from '@nestjs/config';
import { html } from '@nestjs/mail';
import type { Env } from '../../core/config/env.validation.js';
import { oneAtATime } from '../../core/database/one-at-a-time.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { newId } from '../../core/store-api/new-id.js';
import {
  conflict,
  notFound,
  refused,
  unavailable,
  versionConflict,
} from '../../core/store-api/store-error.js';
import { DAY } from '../../core/time/dhaka-day.js';
import type { Prisma, Staff } from '../../generated/prisma/client.js';
import { MailService } from '../../integrations/mail/mail.service.js';
import { AuditService, changedFields, type Actor } from './audit.service.js';
import { RolesService } from './roles.service.js';
import { staffEntity } from './staff-profile.js';
import type {
  AcceptInvite,
  StaffCreate,
  StaffUpdate,
} from './staff.schemas.js';

type Tx = Prisma.TransactionClient;

const INVITE_TTL = DAY;
/** How long after an invitation or a reset a sign-in may set up an authenticator app. */
export const ENROLL_TTL = DAY;

const digest = (token: string) =>
  createHash('sha256').update(token).digest('hex');

const staffNotFound = () => notFound('This staff member does not exist.');

/** Someone who can sign in. */
export const activeStaff = {
  disabledAt: null,
  passwordHash: { not: null },
} satisfies Prisma.StaffWhereInput;

const statusOf = ({ disabledAt, passwordHash }: Staff) => {
  if (disabledAt) return 'inactive';
  return passwordHash ? 'active' : 'invited';
};

/** Staff accounts as the owner manages them. */
@Injectable()
export class StaffAccountsService {
  private readonly storefront: string | undefined;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly roles: RolesService,
    private readonly mail: MailService,
    private readonly mfa: MfaService,
    private readonly passwords: PasswordHasher,
    config: ConfigService<Env, true>,
  ) {
    this.storefront = config.get('STOREFRONT_URL', { infer: true });
  }

  async list() {
    const staff = await this.prisma.staff.findMany({
      orderBy: { createdAt: 'asc' },
    });
    return { items: await this.toRows(staff) };
  }

  async create({ name, email, role }: StaffCreate, actor: Actor) {
    this.assertCanInvite();
    const { token, columns } = newInvite();
    const staff = await this.prisma.$transaction(async (tx) => {
      await oneAtATime(tx, 'staff');
      await this.roles.assertExists(tx, role);
      if ((await tx.staff.count({ where: { email } })) > 0)
        throw conflict('EMAIL_TAKEN', 'Someone already has this email.');
      const created = await tx.staff.create({
        data: { id: newId('stf'), name, email, role, ...columns },
      });
      const names = await this.roles.namesOf([role], tx);
      await this.audit.write(tx, actor, {
        action: 'invited',
        entity: staffEntity(created),
        changes: [
          { field: 'role', before: null, after: names.get(role) ?? role },
        ],
      });
      return created;
    });
    await this.sendInvite(staff, token);
    return this.row(staff);
  }

  /** A new role or no access any more ends every sign-in of theirs at once. */
  async update(
    id: string,
    { name, role, active, version }: StaffUpdate,
    actor: Actor,
  ) {
    const staff = await this.prisma.$transaction(async (tx) => {
      await oneAtATime(tx, 'staff');
      const before = await load(tx, id);
      if (before.version !== version) throw versionConflict('staff member');
      const wasActive = before.disabledAt === null;
      const losesAccess = role !== before.role || (wasActive && !active);
      if (id === actor.staff.id && losesAccess)
        throw conflict('OWN_ACCOUNT', 'Ask another owner to change yours.');
      if (role !== before.role) await this.roles.assertExists(tx, role);
      if (losesAccess && before.role === 'owner') {
        const owners = await tx.staff.count({
          where: { role: 'owner', id: { not: id }, ...activeStaff },
        });
        if (owners === 0)
          throw conflict('LAST_OWNER', 'The shop needs an active owner.');
      }
      const after = await tx.staff.update({
        where: { id },
        data: {
          name,
          role,
          disabledAt: active ? null : (before.disabledAt ?? new Date()),
          version: { increment: 1 },
          ...(losesAccess && { sessions: { deleteMany: {} } }),
        },
      });
      const names = await this.roles.namesOf([before.role, role], tx);
      const nameOf = (id: string) => names.get(id) ?? id;
      await this.audit.write(tx, actor, {
        action: 'updated',
        entity: staffEntity(after),
        changes: changedFields(
          ['name', 'role', 'active'],
          // That the name changed, not from what.
          { name: null, role: nameOf(before.role), active: wasActive },
          { name: null, role: nameOf(role), active },
        ).concat(
          name === before.name
            ? []
            : [{ field: 'name', before: null, after: null }],
        ),
      });
      return after;
    });
    return this.row(staff);
  }

  async invite(id: string, actor: Actor): Promise<void> {
    this.assertCanInvite();
    const { token, columns } = newInvite();
    const staff = await this.prisma.$transaction(async (tx) => {
      await oneAtATime(tx, 'staff');
      const before = await load(tx, id);
      if (statusOf(before) !== 'invited')
        throw conflict('ALREADY_ACTIVE', 'They already have an account.');
      await this.audit.write(tx, actor, {
        action: 'invited',
        entity: staffEntity(before),
      });
      // The invitation sent before stops working.
      return tx.staff.update({ where: { id }, data: columns });
    });
    await this.sendInvite(staff, token);
  }

  /** For a lost phone: the old app stops working, and the next sign-in shows a new key. */
  async resetTwoStep(id: string, actor: Actor): Promise<void> {
    const staff = await load(this.prisma, id);
    await this.mfa.disable(id);
    await this.prisma.$transaction(async (tx) => {
      await tx.staff.update({
        where: { id },
        data: {
          enrollUntil: new Date(Date.now() + ENROLL_TTL),
          version: { increment: 1 },
          sessions: { deleteMany: {} },
        },
      });
      await this.audit.write(tx, actor, {
        action: 'updated',
        entity: staffEntity(staff),
        changes: [{ field: 'twoStep', before: 'on', after: 'off' }],
      });
    });
  }

  /** Only an account nobody used: the others are switched off, so the log keeps its names. */
  async remove(id: string, actor: Actor): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await oneAtATime(tx, 'staff');
      const staff = await load(tx, id);
      const actions = await tx.auditEntry.count({ where: { actorId: id } });
      if (staff.lastSignInAt || actions > 0 || id === actor.staff.id)
        throw conflict('ACCOUNT_USED', 'They have signed in. Switch it off.');
      await tx.staff.delete({ where: { id } });
      await this.audit.write(tx, actor, {
        action: 'deleted',
        entity: staffEntity(staff),
      });
    });
    await this.mfa.disable(id);
  }

  /** An unknown, a used and an old link look the same. */
  async acceptInvite(
    { token, password }: AcceptInvite,
    origin: Pick<Actor, 'ip' | 'userAgent'>,
  ): Promise<void> {
    const invited = {
      inviteHash: digest(token),
      inviteExpiresAt: { gt: new Date() },
      disabledAt: null,
    };
    const invalid = () =>
      refused('INVITE_INVALID', 'This invitation does not work any more.');
    // Looked up first: hashing a password is slow, and not for everyone who asks.
    if ((await this.prisma.staff.count({ where: invited })) === 0)
      throw invalid();
    const passwordHash = await this.passwords.hash(password);
    await this.prisma.$transaction(async (tx) => {
      const [staff] = await tx.staff.updateManyAndReturn({
        where: invited,
        data: {
          passwordHash,
          inviteHash: null,
          inviteExpiresAt: null,
          enrollUntil: new Date(Date.now() + ENROLL_TTL),
          version: { increment: 1 },
        },
      });
      // Used twice at once: the first one wins.
      if (!staff) throw invalid();
      await this.audit.write(
        tx,
        { staff, ...origin },
        { action: 'changedPassword', entity: staffEntity(staff) },
      );
    });
  }

  private async row(staff: Staff) {
    const [row] = await this.toRows([staff]);
    return row!;
  }

  private async toRows(staff: Staff[]) {
    const [apps, names] = await Promise.all([
      this.prisma.mfaAuthenticator.findMany({
        where: { userId: { in: staff.map(({ id }) => id) }, confirmed: true },
        select: { userId: true },
      }),
      this.roles.namesOf(staff.map(({ role }) => role)),
    ]);
    const enrolled = new Set(apps.map(({ userId }) => userId));
    return staff.map((member) => {
      const roleName = names.get(member.role);
      return {
        id: member.id,
        name: member.name,
        email: member.email,
        role: member.role,
        ...(roleName !== undefined && { roleName }),
        status: statusOf(member),
        twoStep: enrolled.has(member.id),
        lastSignInAt: member.lastSignInAt?.toISOString() ?? null,
        version: member.version,
      };
    });
  }

  private assertCanInvite(): void {
    if (!this.mail.isConfigured() || !this.storefront)
      throw unavailable(
        'Invitations need email (SMTP_*) and STOREFRONT_URL. Until then: npm run staff.',
      );
  }

  private async sendInvite({ name, email }: Staff, token: string) {
    const link = `${this.storefront}/admin/invite?token=${token}`;
    await this.mail.send(
      email,
      {
        subject: 'Your invitation to the Etaan staff console',
        text: `Hello ${name},\n\nChoose your password here within 24 hours:\n${link}\n\nIf you did not expect this, ignore this email.`,
        html: html`<p>Hello ${name},</p>
          <p>
            <a href="${link}">Choose your password</a> within 24 hours. The link
            works once.
          </p>
          <p>If you did not expect this, ignore this email.</p>`.toString(),
      },
      { sensitive: true },
    );
  }
}

function newInvite() {
  const token = randomBytes(32).toString('base64url');
  return {
    token,
    columns: {
      inviteHash: digest(token),
      inviteExpiresAt: new Date(Date.now() + INVITE_TTL),
    },
  };
}

async function load(db: Tx, id: string): Promise<Staff> {
  const staff = await db.staff.findUnique({ where: { id } });
  if (!staff) throw staffNotFound();
  return staff;
}
