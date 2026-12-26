import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { oneAtATime } from '../../core/database/one-at-a-time.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import {
  badChoice,
  conflict,
  notFound,
  versionConflict,
} from '../../core/store-api/store-error.js';
import { unique } from '../../core/store-api/fields.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { CatalogStore } from '../catalog/catalog.store.js';
import {
  AuditService,
  changedFields,
  type Actor,
} from '../staff/audit.service.js';
import type { EntryCreate, ListInput } from './list.schemas.js';
import {
  LIST_KINDS,
  LISTS,
  type ListItem,
  type ListKind,
  type ListTable,
} from './list-tables.js';

type Tx = Prisma.TransactionClient;

const MAX_ENTRIES = 80;
/** With a colour in front of it, a product's SKU ids stay short. */
const MAX_ID = 40;

const nameTaken = () =>
  conflict('NAME_TAKEN', 'This name is in the list already.');
const sameText = (a: string, b: string) =>
  a.toLocaleLowerCase() === b.toLocaleLowerCase();

const shown = (items: ListItem[]) => ({
  items: items.map(
    ({ name, hidden, swatch, sizes }) =>
      `${name}${swatch ? ` ${swatch}` : ''}${sizes ? ` (${sizes.join(', ')})` : ''}${hidden ? ' (hidden)' : ''}`,
  ),
});

/** Colours, size sets, order tags…: the lists the shop's owner keeps. */
@Injectable()
export class ListsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogStore,
    private readonly audit: AuditService,
  ) {}

  async all() {
    return {
      lists: await Promise.all(
        LIST_KINDS.map((kind) => this.read(this.prisma, kind)),
      ),
    };
  }

  /** The whole list in its new order. What is in use can be hidden, not taken out. */
  save(kindName: string, { version, items }: ListInput, actor: Actor) {
    const kind = kindNamed(kindName);
    const table: ListTable = LISTS[kind];
    return this.inTurn(table, async (tx) => {
      await this.raise(tx, kind, version);
      const before = await table.read(tx);
      const names = items.map(({ name }) => name.toLocaleLowerCase());
      if (!unique(names)) throw nameTaken();
      const taken = new Set(before.map(({ id }) => id));
      const after = items.map((item) => {
        if (item.id !== null && !before.some(({ id }) => id === item.id))
          throw badChoice('items');
        return complete(table, {
          ...item,
          id: item.id ?? newEntryId(item.name, taken),
        });
      });
      const gone = before.filter(
        ({ id }) => !after.some((entry) => entry.id === id),
      );
      await assertUnused(tx, table, gone);
      if (kind === 'size-sets') await assertSizesUnused(tx, before, after);
      await table.remove(
        tx,
        gone.map(({ id }) => id),
      );
      for (const [position, item] of after.entries())
        await table.write(tx, item, position);
      await this.log(tx, actor, kind, before, after);
      return this.read(tx, kind);
    });
  }

  /** One entry at the end, from the place where staff miss it. */
  add(kindName: string, { name, swatch, sizes }: EntryCreate, actor: Actor) {
    const kind = kindNamed(kindName);
    const table: ListTable = LISTS[kind];
    return this.inTurn(table, async (tx) => {
      await this.raise(tx, kind);
      const before = await table.read(tx);
      if (before.some((entry) => sameText(entry.name, name))) throw nameTaken();
      if (before.length >= MAX_ENTRIES) throw badChoice('name');
      const id = newEntryId(name, new Set(before.map((entry) => entry.id)));
      const item = complete(table, { id, name, hidden: false, swatch, sizes });
      await table.write(tx, item, before.length);
      await this.log(tx, actor, kind, before, [...before, item]);
      return { id, name };
    });
  }

  private async read(db: Tx, kind: ListKind) {
    const table: ListTable = LISTS[kind];
    const row = await db.shopList.findUnique({ where: { kind } });
    const items = await table.read(db);
    const uses = await table.uses(db);
    return {
      kind,
      version: row?.version ?? 1,
      items: items.map((item) => ({ ...item, uses: uses.get(item.id) ?? 0 })),
    };
  }

  private async raise(tx: Tx, kind: ListKind, version?: number) {
    const row = await tx.shopList.findUnique({ where: { kind } });
    const current = row?.version ?? 1;
    if (version !== undefined && version !== current)
      throw versionConflict('list');
    await tx.shopList.upsert({
      where: { kind },
      create: { kind, version: current + 1 },
      update: { version: current + 1 },
    });
  }

  private inTurn<T>(
    { inCatalogue }: ListTable,
    work: (tx: Tx) => Promise<T>,
  ): Promise<T> {
    const locked = async (tx: Tx) => {
      await oneAtATime(tx, 'lists');
      return work(tx);
    };
    return inCatalogue
      ? this.catalog.write(locked)
      : this.prisma.$transaction(locked);
  }

  private log(
    tx: Tx,
    actor: Actor,
    kind: ListKind,
    before: ListItem[],
    after: ListItem[],
  ) {
    return this.audit.write(tx, actor, {
      action: 'updated',
      entity: { type: 'setting', id: kind, label: kind },
      changes: changedFields(['items'], shown(before), shown(after)),
    });
  }
}

function kindNamed(name: string): ListKind {
  const kind = LIST_KINDS.find((known) => known === name);
  if (!kind) throw notFound('This list does not exist.');
  return kind;
}

/** Only what this list knows; a colour without its swatch isn't one. */
function complete({ extra }: ListTable, item: ListItem): ListItem {
  const { id, name, hidden } = item;
  if (!extra) return { id, name, hidden };
  if (!item[extra]) throw badChoice(extra);
  return { id, name, hidden, [extra]: item[extra] };
}

/** "Off white" → "off-white": it is in addresses, and stays when the name changes. */
function newEntryId(name: string, taken: Set<string>): string {
  const slug = name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, MAX_ID - 4)
    .replace(/^-+|-+$/g, '');
  // A Bangla name leaves nothing to make an address of.
  const base = slug || `x${randomBytes(4).toString('hex')}`;
  for (let n = 1; ; n += 1) {
    const id = n === 1 ? base : `${base}-${n}`;
    if (taken.has(id)) continue;
    taken.add(id);
    return id;
  }
}

async function assertUnused(tx: Tx, table: ListTable, gone: ListItem[]) {
  if (gone.length === 0) return;
  const uses = await table.uses(tx);
  const used = gone.filter(({ id }) => uses.has(id));
  if (used.length > 0)
    throw conflict('IN_USE', 'It is still used: hide it instead.', {
      ids: used.map(({ id }) => id),
    });
}

/** A size stays in its set while a product comes in it. */
async function assertSizesUnused(
  tx: Tx,
  before: ListItem[],
  after: ListItem[],
): Promise<void> {
  for (const { id, sizes = [] } of after) {
    const removed = (
      before.find((entry) => entry.id === id)?.sizes ?? []
    ).filter((size) => !sizes.includes(size));
    if (removed.length === 0) continue;
    const products = await tx.product.count({
      where: { sizeSet: id, sizes: { hasSome: removed } },
    });
    if (products > 0)
      throw conflict('IN_USE', 'Products come in this size.', {
        ids: [id],
        sizes: removed,
      });
  }
}
