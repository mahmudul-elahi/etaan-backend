import { Injectable } from '@nestjs/common';
import { oneAtATime } from '../../core/database/one-at-a-time.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { holds, pageOfAll, sortRows } from '../../core/store-api/list-query.js';
import { newId } from '../../core/store-api/new-id.js';
import { notFound, versionConflict } from '../../core/store-api/store-error.js';
import type { Prisma, Supplier } from '../../generated/prisma/client.js';
import { money } from '../catalog/product-facts.js';
import { inUse, ItemKinds, MAX_USES } from '../items/item-kinds.js';
import {
  AuditService,
  changedFields,
  type Actor,
} from '../staff/audit.service.js';
import { nameTaken, sameName } from '../staff/roles.service.js';
import { purchaseRows, toPurchaseRow } from './purchase-views.js';
import type {
  SupplierCreate,
  SupplierList,
  SupplierUpdate,
} from './stock.schemas.js';

type Tx = Prisma.TransactionClient;

const RECENT = 10;

const asEntity = ({ id, name }: Supplier) => ({
  type: 'supplier',
  id,
  label: name,
});

interface Bought {
  purchases: number;
  spent: number;
  last: Date | null;
}
const NOTHING: Bought = { purchases: 0, spent: 0, last: null };

const toRow = (supplier: Supplier, { purchases, spent, last }: Bought) => ({
  id: supplier.id,
  name: supplier.name,
  phone: supplier.phone,
  active: supplier.active,
  purchases,
  spent: money(spent),
  lastPurchaseAt: last?.toISOString() ?? null,
});

/** Who the shop buys from. */
@Injectable()
export class SuppliersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    kinds: ItemKinds,
  ) {
    kinds.register<Supplier>({
      kind: 'suppliers',
      area: 'purchases',
      entityType: 'supplier',
      table: (tx) => tx.supplier,
      nameOf: ({ name }) => name,
      activeAs: (active) => ({ active }),
      // Drafts in the bin count too: they may come back.
      assertDeletable: async (tx, { id }) => {
        const purchases = await tx.purchase.findMany({
          where: { supplierId: id },
          orderBy: { createdAt: 'desc' },
          take: MAX_USES,
        });
        if (purchases.length > 0)
          throw inUse(
            purchases.map((purchase) => ({
              kind: 'purchases',
              id: purchase.id,
              label: purchase.number,
            })),
          );
      },
      assertRestorable: async (tx, { name }) => {
        if (await isTaken(tx, name)) throw nameTaken('supplier');
      },
    });
  }

  async list({ q, sort, ...page }: SupplierList) {
    const [suppliers, bought] = await Promise.all([
      this.prisma.supplier.findMany({
        where: { deletedAt: null },
        orderBy: { name: 'asc' },
      }),
      this.bought(),
    ]);
    const rows = suppliers
      .filter(({ name, phone }) => holds(q, name, phone))
      .map((supplier) => ({
        supplier,
        bought: bought.get(supplier.id) ?? NOTHING,
      }));
    const sorted = sortRows(rows, sort ?? 'name', {
      name: ({ supplier }) => supplier.name,
      purchases: ({ bought }) => bought.purchases,
      spent: ({ bought }) => bought.spent,
      last: ({ bought }) => bought.last,
    });
    const { items, ...rest } = pageOfAll(sorted, page);
    return {
      items: items.map((row) => toRow(row.supplier, row.bought)),
      ...rest,
    };
  }

  async options() {
    return {
      items: await this.prisma.supplier.findMany({
        where: { active: true, deletedAt: null },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
    };
  }

  async one(id: string) {
    const [supplier, bought, recent] = await Promise.all([
      this.prisma.supplier.findFirst({ where: { id, deletedAt: null } }),
      this.bought(id),
      this.prisma.purchase.findMany({
        where: { supplierId: id, deletedAt: null },
        include: purchaseRows,
        orderBy: [{ day: 'desc' }, { number: 'desc' }],
        take: RECENT,
      }),
    ]);
    if (!supplier) throw supplierNotFound();
    return {
      ...toRow(supplier, bought.get(id) ?? NOTHING),
      email: supplier.email,
      address: supplier.address,
      note: supplier.note,
      version: supplier.version,
      recent: recent.map(toPurchaseRow),
    };
  }

  async create(input: SupplierCreate, actor: Actor) {
    const id = await this.inTurn(async (tx) => {
      if (await isTaken(tx, input.name)) throw nameTaken('supplier');
      const supplier = await tx.supplier.create({
        data: { id: newId('sup'), ...input },
      });
      await this.audit.write(tx, actor, {
        action: 'created',
        entity: asEntity(supplier),
      });
      return supplier.id;
    });
    return this.one(id);
  }

  async update(
    id: string,
    { version, ...input }: SupplierUpdate,
    actor: Actor,
  ) {
    await this.inTurn(async (tx) => {
      const before = await tx.supplier.findUnique({ where: { id } });
      if (!before || before.deletedAt) throw supplierNotFound();
      if (before.version !== version) throw versionConflict('supplier');
      if (await isTaken(tx, input.name, id)) throw nameTaken('supplier');
      const after = await tx.supplier.update({
        where: { id },
        data: { ...input, version: version + 1 },
      });
      await this.audit.write(tx, actor, {
        action: 'updated',
        entity: asEntity(after),
        changes: changedFields(['name', 'active'], before, after),
      });
    });
    return this.one(id);
  }

  /** What was received from each. */
  private async bought(supplierId?: string): Promise<Map<string, Bought>> {
    const groups = await this.prisma.purchase.groupBy({
      by: ['supplierId'],
      where: { status: 'received', supplierId },
      _count: { _all: true },
      _sum: { total: true },
      _max: { receivedAt: true },
    });
    return new Map(
      groups.map((group) => [
        group.supplierId,
        {
          purchases: group._count._all,
          spent: group._sum.total ?? 0,
          last: group._max.receivedAt,
        },
      ]),
    );
  }

  private inTurn<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await oneAtATime(tx, 'suppliers');
      return work(tx);
    });
  }
}

const supplierNotFound = () => notFound('This supplier does not exist.');

const isTaken = async (tx: Tx, name: string, selfId?: string) =>
  (await tx.supplier.count({
    where: {
      name: sameName(name),
      deletedAt: null,
      ...(selfId && { id: { not: selfId } }),
    },
  })) > 0;
