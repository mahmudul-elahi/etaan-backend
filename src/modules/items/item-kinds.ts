import { Global, Injectable, Module } from '@nestjs/common';
import { conflict } from '../../core/store-api/store-error.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { Permission } from '../staff/permissions.js';
import type { SignedInStaff } from '../staff/staff.guard.js';

// What the lists of the console have in common: things that can be switched on and off, copied,
// put in the bin and brought back. A feature registers its kinds; ItemsService does the rest.

type Tx = Prisma.TransactionClient;

/** The columns each of these tables has. */
export interface Binnable {
  id: string;
  deletedAt: Date | null;
  deletedBy: string | null;
}

/** Where something is used; at most five are told. */
export interface ItemUse {
  kind: string;
  id: string;
  label: string;
}
export const MAX_USES = 5;

/** As much of a Prisma table as this needs. */
interface Table<Row> {
  findFirst(args: { where: object }): Promise<Row | null>;
  findMany(args: { where: object }): Promise<Row[]>;
  update(args: { where: { id: string }; data: object }): Promise<unknown>;
  delete(args: { where: { id: string } }): Promise<unknown>;
}

type AreaOf<P> = P extends `${infer Area}.create` ? Area : never;

export interface ItemKind<Row extends Binnable = Binnable> {
  /** As in the address: "size-guides". */
  kind: string;
  area: AreaOf<Permission>;
  /** As in the audit log: "sizeGuide". */
  entityType: string;
  table(tx: Tx): unknown;
  nameOf(row: Row): string;
  /** For the audit log, where the name could be about a person. */
  auditLabelOf?(row: Row): string;
  /** Finds it by something else than its id. */
  whereId?(id: string): object;
  /** The id callers know it by. */
  idOf?(row: Row): string;
  /** The shop's catalogue shows it: every server has to read it again. */
  inCatalogue?: boolean;
  /** Which column `on` and `off` set, and to what. Without it they aren't possible. */
  activeAs?(active: boolean): object;
  /** Throws when it always has to be on. */
  assertSwitchable?(row: Row): void;
  /** Makes the new one, switched off or as a draft. */
  copy?(tx: Tx, row: Row, staff: SignedInStaff): Promise<Row>;
  /** Throws when it can't go to the bin; `inUse` says where it is used. */
  assertDeletable?(tx: Tx, row: Row, staff: SignedInStaff): Promise<void>;
  /** Throws when its name, code or address was taken meanwhile. */
  assertRestorable?(tx: Tx, row: Row): Promise<void>;
  /** Before it is deleted for good. */
  onPurge?(tx: Tx, row: Row): Promise<void>;
}

export const tableOf = <Row extends Binnable>(kind: ItemKind<Row>, tx: Tx) =>
  kind.table(tx) as Table<Row>;

export const inUse = (uses: ItemUse[]) =>
  conflict('IN_USE', 'It is still used.', { uses: uses.slice(0, MAX_USES) });

/** "Eid (copy)", then "Eid (copy 2)"…, short enough for the field it goes in. */
export async function freeCopyName(
  name: string,
  maxLength: number,
  isTaken: (name: string) => Promise<boolean>,
): Promise<string> {
  for (let n = 1; ; n += 1) {
    const suffix = n === 1 ? ' (copy)' : ` (copy ${n})`;
    const candidate = `${name.slice(0, maxLength - suffix.length)}${suffix}`;
    if (!(await isTaken(candidate))) return candidate;
  }
}

@Injectable()
export class ItemKinds {
  private readonly kinds = new Map<string, ItemKind>();

  register<Row extends Binnable>(kind: ItemKind<Row>): void {
    this.kinds.set(kind.kind, kind as unknown as ItemKind);
  }

  find(kind: string): ItemKind | undefined {
    return this.kinds.get(kind);
  }

  all(): ItemKind[] {
    return [...this.kinds.values()];
  }
}

@Global()
@Module({ providers: [ItemKinds], exports: [ItemKinds] })
export class ItemKindsModule {}
