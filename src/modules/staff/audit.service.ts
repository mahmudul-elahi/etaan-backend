import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service.js';
import type {
  AuditEntry,
  Prisma,
  Staff,
} from '../../generated/prisma/client.js';
import type { AuditAction } from '../../generated/prisma/enums.js';
import { readable } from './audit-text.js';
import type { AuditQuery } from './staff.schemas.js';

/** Who did it, and from where. */
export interface Actor {
  staff: Pick<Staff, 'id' | 'name' | 'role'>;
  /** The name of their own role; null for a built-in one. */
  roleName?: string | null;
  ip: string | null;
  userAgent: string | null;
}

export interface AuditChange {
  field: string;
  before: string | null;
  after: string | null;
}

export interface AuditRecord {
  action: AuditAction;
  entity: { type: string; id: string; label: string };
  changes?: AuditChange[];
}

const MAX_CHANGES = 50;

/** A value as the log shows it: short text, lists joined. */
type Shown = string | number | boolean | string[] | null;
const asText = (value: Shown): string | null => {
  if (value === null) return null;
  return Array.isArray(value) ? value.join(', ') : String(value);
};
const MAX_TEXT = 200;
const cut = (text: string | null) =>
  text !== null && text.length > MAX_TEXT
    ? `${text.slice(0, MAX_TEXT - 1)}…`
    : text;

/** The fields that differ between two versions of something. */
export function changedFields<K extends string>(
  fields: readonly K[],
  before: Record<K, Shown>,
  after: Record<K, Shown>,
): AuditChange[] {
  return fields
    .map((field) => ({
      field,
      before: asText(before[field]),
      after: asText(after[field]),
    }))
    .filter((change) => change.before !== change.after)
    .map(({ field, before: was, after: is }) => ({
      field,
      before: cut(was),
      after: cut(is),
    }));
}

const toResponse = (entry: AuditEntry) => ({
  id: entry.id,
  at: entry.at.toISOString(),
  actor: {
    id: entry.actorId,
    name: entry.actorName,
    role: entry.actorRole,
    ...(entry.actorRoleName && { roleName: entry.actorRoleName }),
  },
  action: entry.action,
  entity: {
    type: entry.entityType,
    id: entry.entityId,
    label: entry.entityLabel,
  },
  changes: (entry.changes as unknown as AuditChange[]).map(
    ({ field, before, after }) => ({
      field,
      before: readable(field, before),
      after: readable(field, after),
    }),
  ),
  ip: entry.ip,
  userAgent: entry.userAgent,
});

/** The staff console's log of who changed what. */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /** Pass the transaction of the change itself, so neither is ever saved without the other. */
  async write(
    tx: Prisma.TransactionClient,
    actor: Actor,
    ...records: AuditRecord[]
  ): Promise<void> {
    await tx.auditEntry.createMany({
      data: records.map(({ action, entity, changes = [] }) => ({
        actorId: actor.staff.id,
        actorName: actor.staff.name,
        actorRole: actor.staff.role,
        actorRoleName: actor.roleName ?? null,
        action,
        entityType: entity.type,
        entityId: entity.id.slice(0, 80),
        entityLabel: entity.label.slice(0, 200),
        changes: changes.slice(0, MAX_CHANGES) as unknown as Prisma.JsonArray,
        ip: actor.ip,
        userAgent: actor.userAgent?.slice(0, 300) ?? null,
      })),
    });
  }

  async list({ page, pageSize, entity, entityId, actor }: AuditQuery) {
    const where: Prisma.AuditEntryWhereInput = {
      entityType: entity,
      entityId,
      actorId: actor,
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.auditEntry.findMany({
        where,
        orderBy: [{ at: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.auditEntry.count({ where }),
    ]);
    return { items: items.map(toResponse), page, pageSize, total };
  }

  async latest(count: number) {
    const items = await this.prisma.auditEntry.findMany({
      orderBy: [{ at: 'desc' }, { id: 'desc' }],
      take: count,
    });
    return items.map(toResponse);
  }
}
