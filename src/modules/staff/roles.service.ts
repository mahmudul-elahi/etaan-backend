import { Injectable } from '@nestjs/common';
import { oneAtATime } from '../../core/database/one-at-a-time.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { newId } from '../../core/store-api/new-id.js';
import {
  badChoice,
  conflict,
  notFound,
  versionConflict,
} from '../../core/store-api/store-error.js';
import type { CustomRole, Prisma } from '../../generated/prisma/client.js';
import {
  freeCopyName,
  inUse,
  ItemKinds,
  MAX_USES,
} from '../items/item-kinds.js';
import { AuditService, changedFields, type Actor } from './audit.service.js';
import {
  allowedInOwnRole,
  BUILT_IN_ROLE_IDS,
  BUILT_IN_ROLES,
  canOpenItsAreas,
  isBuiltIn,
  permissionsOf,
  type Permission,
} from './permissions.js';
import type { RoleCreate, RoleUpdate } from './staff.schemas.js';

type Tx = Prisma.TransactionClient;

/** What someone with this role may do now. */
export interface Access {
  permissions: Permission[];
  /** Only for an own role: the console knows the names of the built-in ones. */
  roleName: string | null;
}

const roleNotFound = () => notFound('This role does not exist.');
export const nameTaken = (what: string) =>
  conflict('NAME_TAKEN', `Another ${what} already has this name.`);

const asEntity = ({ id, name }: Pick<CustomRole, 'id' | 'name'>) => ({
  type: 'role',
  id,
  label: name,
});

/** Capitals don't make another name. */
export const sameName = (name: string) => ({
  equals: name,
  mode: 'insensitive' as const,
});

/** The seven built-in roles, which nobody can change, and the ones the owner makes. */
@Injectable()
export class RolesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    kinds: ItemKinds,
  ) {
    kinds.register<CustomRole>({
      kind: 'roles',
      area: 'staff',
      entityType: 'role',
      // Built-in ones are found too, so that they are refused and not unknown.
      table: (tx) => withBuiltIn(tx),
      nameOf: ({ name }) => name,
      copy: async (tx, { name, permissions }) =>
        addRole(
          tx,
          await freeCopyName(name, 40, (copy) => isNameTaken(tx, copy)),
          permissions,
        ),
      assertDeletable: async (tx, { id }) => {
        if (isBuiltIn(id))
          throw conflict('FIXED', 'Built-in roles cannot be deleted.');
        const people = await tx.staff.findMany({
          where: { role: id },
          take: MAX_USES,
        });
        if (people.length > 0)
          throw inUse(
            people.map((person) => ({
              kind: 'staff',
              id: person.id,
              label: person.name,
            })),
          );
      },
      assertRestorable: async (tx, { name }) => {
        if (await isNameTaken(tx, name)) throw nameTaken('role');
      },
    });
  }

  async accessOf(role: string): Promise<Access> {
    if (isBuiltIn(role))
      return { permissions: permissionsOf(role), roleName: null };
    const own = await this.prisma.customRole.findUnique({
      where: { id: role },
    });
    return {
      permissions: own ? allowedInOwnRole(own.permissions) : [],
      roleName: own?.name ?? role,
    };
  }

  /** The names of these own roles, by id. */
  async namesOf(
    roles: string[],
    db: Tx = this.prisma,
  ): Promise<Map<string, string>> {
    const own = await db.customRole.findMany({
      where: { id: { in: roles.filter((role) => !isBuiltIn(role)) } },
      select: { id: true, name: true },
    });
    return new Map(own.map(({ id, name }) => [id, name]));
  }

  async assertExists(tx: Tx, role: string): Promise<void> {
    if (isBuiltIn(role)) return;
    const own = await tx.customRole.findUnique({ where: { id: role } });
    if (!own || own.deletedAt) throw badChoice('role');
  }

  async list() {
    const [own, staff] = await Promise.all([
      this.prisma.customRole.findMany({
        where: { deletedAt: null },
        orderBy: { name: 'asc' },
      }),
      this.prisma.staff.groupBy({ by: ['role'], _count: { _all: true } }),
    ]);
    const count = (role: string) =>
      staff.find((group) => group.role === role)?._count._all ?? 0;
    return {
      items: [
        ...BUILT_IN_ROLE_IDS.map((id) => builtIn(id, count(id))),
        ...own.map((role) => toRole(role, count(role.id))),
      ],
    };
  }

  async one(id: string) {
    const staff = await this.prisma.staff.count({ where: { role: id } });
    if (isBuiltIn(id)) return builtIn(id, staff);
    return toRole(await load(this.prisma, id), staff);
  }

  /** A copy of another role under a new name, without what only the owner may do. */
  async create({ name, from }: RoleCreate, actor: Actor) {
    const role = await this.prisma.$transaction(async (tx) => {
      await oneAtATime(tx, 'roles');
      await assertFree(tx, name);
      const permissions = isBuiltIn(from)
        ? permissionsOf(from)
        : (
            await load(tx, from).catch(() => {
              throw badChoice('from');
            })
          ).permissions;
      const created = await addRole(tx, name, permissions);
      await this.audit.write(tx, actor, {
        action: 'created',
        entity: asEntity(created),
      });
      return created;
    });
    return this.one(role.id);
  }

  async update(
    id: string,
    { name, permissions, version }: RoleUpdate,
    actor: Actor,
  ) {
    if (isBuiltIn(id))
      throw conflict('BUILT_IN', 'Built-in roles cannot be changed.');
    if (
      allowedInOwnRole(permissions).length !== permissions.length ||
      !canOpenItsAreas(permissions)
    )
      throw badChoice('permissions');
    await this.prisma.$transaction(async (tx) => {
      await oneAtATime(tx, 'roles');
      const before = await load(tx, id);
      if (before.version !== version) throw versionConflict('role');
      await assertFree(tx, name, id);
      const after = await tx.customRole.update({
        where: { id },
        data: { name, permissions, version: { increment: 1 } },
      });
      await this.audit.write(tx, actor, {
        action: 'updated',
        entity: asEntity(after),
        changes: [
          ...changedFields(['name'], before, after),
          ...permissionChanges(before.permissions, after.permissions),
        ],
      });
    });
    return this.one(id);
  }
}

const addRole = (tx: Tx, name: string, permissions: string[]) =>
  tx.customRole.create({
    data: {
      id: newId('role'),
      name,
      permissions: allowedInOwnRole(permissions),
    },
  });

/** The table of own roles, in which the built-in ones can be found as well. */
const withBuiltIn = (tx: Tx) => ({
  findFirst: async (args: {
    where: { id: string; deletedAt: null | object };
  }) => {
    const { id, deletedAt } = args.where;
    if (!isBuiltIn(id) || deletedAt !== null)
      return tx.customRole.findFirst(args);
    return {
      id,
      name: BUILT_IN_ROLES[id],
      permissions: permissionsOf(id),
      deletedAt: null,
      deletedBy: null,
    };
  },
  findMany: (args: { where: object }) => tx.customRole.findMany(args),
  update: (args: { where: { id: string }; data: object }) =>
    tx.customRole.update(args),
  delete: (args: { where: { id: string } }) => tx.customRole.delete(args),
});

/** One line for each right given or taken: the list as a whole is too long to read. */
const permissionChanges = (before: string[], after: string[]) => [
  ...before
    .filter((code) => !after.includes(code))
    .map((code) => ({ field: code, before: 'yes', after: 'no' })),
  ...after
    .filter((code) => !before.includes(code))
    .map((code) => ({ field: code, before: 'no', after: 'yes' })),
];

async function load(db: Tx, id: string): Promise<CustomRole> {
  const role = await db.customRole.findUnique({ where: { id } });
  if (!role || role.deletedAt) throw roleNotFound();
  return role;
}

async function isNameTaken(tx: Tx, name: string, selfId?: string) {
  const isBuiltInName = Object.values(BUILT_IN_ROLES).some(
    (taken) => taken.toLowerCase() === name.toLowerCase(),
  );
  const others = await tx.customRole.count({
    where: {
      name: sameName(name),
      deletedAt: null,
      ...(selfId && { id: { not: selfId } }),
    },
  });
  return isBuiltInName || others > 0;
}

async function assertFree(tx: Tx, name: string, selfId?: string) {
  if (await isNameTaken(tx, name, selfId)) throw nameTaken('role');
}

const builtIn = (id: keyof typeof BUILT_IN_ROLES, staff: number) => ({
  id,
  name: BUILT_IN_ROLES[id],
  builtIn: true,
  permissions: permissionsOf(id) as string[],
  staff,
  version: 1,
});

const toRole = (role: CustomRole, staff: number) => ({
  id: role.id,
  name: role.name,
  builtIn: false,
  permissions: allowedInOwnRole(role.permissions) as string[],
  staff,
  version: role.version,
});
