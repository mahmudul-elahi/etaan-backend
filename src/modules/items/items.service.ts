import { Injectable, Logger } from '@nestjs/common';
import { oneAtATime } from '../../core/database/one-at-a-time.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { holds, pageOfAll } from '../../core/store-api/list-query.js';
import { notFound, StoreError } from '../../core/store-api/store-error.js';
import { DAY } from '../../core/time/dhaka-day.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { CatalogStore } from '../catalog/catalog.store.js';
import { AuditService } from '../staff/audit.service.js';
import type { Permission } from '../staff/permissions.js';
import { assertMay, may, type SignedInStaff } from '../staff/staff.guard.js';
import {
  ItemKinds,
  tableOf,
  type Binnable,
  type ItemKind,
  type ItemUse,
} from './item-kinds.js';
import type { BinList, ItemAction } from './item.schemas.js';

type Tx = Prisma.TransactionClient;

/** How long the bin keeps things. */
const KEPT = 30 * DAY;

const RIGHT = {
  on: 'edit',
  off: 'edit',
  copy: 'create',
  delete: 'delete',
  restore: 'delete',
} as const satisfies Record<ItemAction, string>;

const AUDITED = {
  on: 'updated',
  off: 'updated',
  copy: 'copied',
  delete: 'deleted',
  restore: 'restored',
} as const;

const noSuchKind = () => notFound('This list does not exist.');

/** One action for many things at once, and the bin they go to. */
@Injectable()
export class ItemsService {
  private readonly logger = new Logger(ItemsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogStore,
    private readonly kinds: ItemKinds,
    private readonly audit: AuditService,
  ) {}

  /** Each on its own: one that fails doesn't stop the others. */
  async run(
    kindName: string,
    action: ItemAction,
    ids: string[],
    staff: SignedInStaff,
  ) {
    const kind = this.kinds.find(kindName);
    if (!kind || !can(kind, action)) throw noSuchKind();
    assertMay(staff, `${kind.area}.${RIGHT[action]}` as Permission);
    const done: { id: string; name: string; newId: string | null }[] = [];
    const failed: {
      id: string;
      name: string;
      code: string;
      uses: ItemUse[];
    }[] = [];
    for (const id of ids) {
      // Kept outside the transaction: a refusal names the thing it is about.
      const seen = { name: '' };
      try {
        done.push({
          id,
          ...(await this.inTurn(kind, (tx) =>
            this.act(tx, kind, action, id, staff, seen),
          )),
        });
      } catch (error) {
        failed.push({ id, name: seen.name, ...this.reasonOf(error) });
      }
    }
    return { done, failed };
  }

  /** What this person may bring back, newest first. */
  async bin({ q, kind: only, ...page }: BinList, staff: SignedInStaff) {
    if (only && !this.kinds.find(only)) throw noSuchKind();
    const kinds = this.kinds
      .all()
      .filter(
        ({ kind, area }) =>
          (!only || kind === only) &&
          may(staff, `${area}.delete` as Permission),
      );
    const rows = await Promise.all(
      kinds.map(async (kind) => {
        const found = await tableOf(kind, this.prisma).findMany({
          where: { deletedAt: { not: null } },
        });
        return found.map((row) => {
          const deletedAt = row.deletedAt ?? new Date(0);
          return {
            kind: kind.kind,
            id: row.id,
            name: kind.nameOf(row),
            deletedAt: deletedAt.toISOString(),
            deletedBy: row.deletedBy ?? '',
            goesAt: new Date(deletedAt.getTime() + KEPT).toISOString(),
          };
        });
      }),
    );
    return pageOfAll(
      rows
        .flat()
        .filter(({ name }) => holds(q, name))
        .sort((a, b) => b.deletedAt.localeCompare(a.deletedAt)),
      page,
    );
  }

  /** Every night: what was in the bin for 30 days goes for good. */
  async purge(): Promise<void> {
    const before = new Date(Date.now() - KEPT);
    for (const kind of this.kinds.all()) {
      const rows = await tableOf(kind, this.prisma).findMany({
        where: { deletedAt: { lt: before } },
      });
      for (const { id } of rows)
        try {
          await this.prisma.$transaction(async (tx) => {
            // It may have been brought back since.
            const row = await tableOf(kind, tx).findFirst({
              where: { id, deletedAt: { lt: before } },
            });
            if (!row) return;
            await kind.onPurge?.(tx, row);
            await tableOf(kind, tx).delete({ where: { id } });
          });
        } catch (error) {
          this.logger.error(
            `Could not empty the bin of ${kind.kind} ${id}: ${(error as Error).message}`,
          );
        }
    }
  }

  private async act(
    tx: Tx,
    kind: ItemKind,
    action: ItemAction,
    id: string,
    staff: SignedInStaff,
    seen: { name: string },
  ): Promise<{ name: string; newId: string | null }> {
    const table = tableOf(kind, tx);
    const row = await findRow(tx, kind, id, action === 'restore');
    if (!row) throw notFound('It does not exist.');
    const name = kind.nameOf(row);
    seen.name = name;
    const change = (data: object) =>
      table.update({
        where: { id: row.id },
        data: {
          ...data,
          ...('version' in row && { version: { increment: 1 } }),
        },
      });
    let copy: Binnable | null = null;
    let wasOn = false;
    switch (action) {
      case 'on':
      case 'off':
        kind.assertSwitchable?.(row);
        wasOn = isAlready(row, kind.activeAs!(true));
        await change(kind.activeAs!(action === 'on'));
        break;
      case 'copy':
        copy = await kind.copy!(tx, row, staff);
        break;
      case 'delete':
        await kind.assertDeletable?.(tx, row, staff);
        await change({ deletedAt: new Date(), deletedBy: staff.staff.name });
        break;
      case 'restore':
        await kind.assertRestorable?.(tx, row);
        await change({ deletedAt: null, deletedBy: null });
    }
    const about = copy ?? row;
    await this.audit.write(tx, staff, {
      action: AUDITED[action],
      entity: {
        type: kind.entityType,
        id: about.id,
        label: kind.auditLabelOf?.(about) ?? kind.nameOf(about),
      },
      ...((action === 'on' || action === 'off') && {
        changes: [
          {
            field: 'active',
            before: wasOn ? 'yes' : 'no',
            after: action === 'on' ? 'yes' : 'no',
          },
        ],
      }),
    });
    return { name, newId: copy && (kind.idOf?.(copy) ?? copy.id) };
  }

  private inTurn<T>(kind: ItemKind, work: (tx: Tx) => Promise<T>): Promise<T> {
    // The same lock as the feature's own changes: a name that is free stays free.
    const locked = async (tx: Tx) => {
      await oneAtATime(tx, kind.kind);
      return work(tx);
    };
    return kind.inCatalogue
      ? this.catalog.write(locked)
      : this.prisma.$transaction(locked);
  }

  private reasonOf(error: unknown): { code: string; uses: ItemUse[] } {
    if (error instanceof StoreError) {
      const { meta } = error.getResponse() as { meta?: { uses?: ItemUse[] } };
      return { code: error.code, uses: meta?.uses ?? [] };
    }
    this.logger.error(error);
    return { code: 'UNAVAILABLE', uses: [] };
  }
}

const can = (kind: ItemKind, action: ItemAction): boolean => {
  if (action === 'copy') return kind.copy !== undefined;
  if (action === 'on' || action === 'off') return kind.activeAs !== undefined;
  return true;
};

const isAlready = (row: Binnable, state: object): boolean => {
  const now = new Map<string, unknown>(Object.entries(row));
  return Object.entries(state).every(
    ([field, value]) => now.get(field) === value,
  );
};

/** By the id callers use; from the bin by its own id as well, the newest first. */
async function findRow(
  tx: Tx,
  kind: ItemKind,
  id: string,
  fromBin: boolean,
): Promise<Binnable | null> {
  const table = tableOf(kind, tx);
  const deletedAt = fromBin ? { not: null } : null;
  if (!kind.whereId) return table.findFirst({ where: { id, deletedAt } });
  const own = fromBin
    ? await table.findFirst({ where: { id, deletedAt } })
    : null;
  if (own) return own;
  const found = await table.findMany({
    where: { ...kind.whereId(id), deletedAt },
  });
  return (
    found.sort(
      (a, b) => (b.deletedAt?.getTime() ?? 0) - (a.deletedAt?.getTime() ?? 0),
    )[0] ?? null
  );
}
