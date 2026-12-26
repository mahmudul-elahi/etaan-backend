import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service.js';
import { listOf, rowsOf, sortOf } from '../../core/store-api/list-query.js';
import { newId } from '../../core/store-api/new-id.js';
import {
  badChoice,
  notFound,
  versionConflict,
} from '../../core/store-api/store-error.js';
import { dhakaDay } from '../../core/time/dhaka-day.js';
import type {
  Expense,
  Prisma,
  RepeatingExpense,
} from '../../generated/prisma/client.js';
import { money } from '../catalog/product-facts.js';
import { ItemKinds } from '../items/item-kinds.js';
import { isListChoice } from '../lists/list-tables.js';
import {
  AuditService,
  changedFields,
  type Actor,
} from '../staff/audit.service.js';
import type {
  ExpenseCreate,
  ExpenseList,
  ExpenseUpdate,
  RepeatingCreate,
  RepeatingUpdate,
} from './expense.schemas.js';
import { nextOccurrence } from './next-day.js';

type Tx = Prisma.TransactionClient;

const nameOf = ({ category, day, amount }: Expense) =>
  `${category}, ${day}, ৳${(amount / 100).toLocaleString('en-IN')}`;
const asEntity = (expense: Expense) => ({
  type: 'expense',
  id: expense.id,
  label: nameOf(expense),
});
const repeatingEntity = ({ id, category, day }: RepeatingExpense) => ({
  type: 'expense',
  id,
  label: `Every month on day ${day}: ${category}`,
});

const toExpense = (expense: Expense) => ({
  id: expense.id,
  date: expense.day,
  category: expense.category,
  amount: money(expense.amount),
  note: expense.note,
  by: expense.by,
  version: expense.version,
});
const toRepeating = (row: RepeatingExpense) => ({
  id: row.id,
  category: row.category,
  amount: money(row.amount),
  note: row.note,
  day: row.day,
  active: row.active,
  nextOn: row.nextOn,
  version: row.version,
});

/** What the shop spends, beside the goods. */
@Injectable()
export class ExpensesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    kinds: ItemKinds,
  ) {
    kinds.register<Expense>({
      kind: 'expenses',
      area: 'expenses',
      entityType: 'expense',
      table: (tx) => tx.expense,
      nameOf,
      copy: (tx, { category, amount, note }, staff) =>
        tx.expense.create({
          data: {
            id: newId('exp'),
            day: dhakaDay(new Date()),
            category,
            amount,
            note,
            by: staff.staff.name,
          },
        }),
    });
  }

  async list({ category, from, to, sort, ...page }: ExpenseList) {
    const where: Prisma.ExpenseWhereInput = {
      deletedAt: null,
      category,
      day: { gte: from, lte: to },
    };
    const { field, order } = sortOf(sort ?? '-date');
    const [expenses, all] = await Promise.all([
      this.prisma.expense.findMany({
        where,
        orderBy: [
          { [field === 'date' ? 'day' : field]: order },
          { createdAt: 'desc' },
          { id: 'desc' },
        ],
        ...rowsOf(page),
      }),
      this.prisma.expense.aggregate({
        where,
        _sum: { amount: true },
        _count: { _all: true },
      }),
    ]);
    return {
      ...listOf(expenses.map(toExpense), all._count._all, page),
      sum: money(all._sum.amount ?? 0),
    };
  }

  create({ date, ...input }: ExpenseCreate, actor: Actor) {
    return this.prisma.$transaction(async (tx) => {
      await assertKind(tx, input.category);
      const expense = await tx.expense.create({
        data: {
          id: newId('exp'),
          day: date,
          ...input,
          by: actor.staff.name,
        },
      });
      await this.audit.write(tx, actor, {
        action: 'created',
        entity: asEntity(expense),
      });
      return toExpense(expense);
    });
  }

  update(id: string, { version, date, ...input }: ExpenseUpdate, actor: Actor) {
    return this.prisma.$transaction(async (tx) => {
      const before = await find(tx, id);
      if (before.version !== version) throw versionConflict('expense');
      await assertKind(tx, input.category, before.category);
      const [after] = await tx.expense.updateManyAndReturn({
        where: { id, version, deletedAt: null },
        data: { day: date, ...input, version: version + 1 },
      });
      if (!after) throw versionConflict('expense');
      await this.audit.write(tx, actor, {
        action: 'updated',
        entity: asEntity(after),
        changes: changedFields(['day', 'category', 'amount'], before, after),
      });
      return toExpense(after);
    });
  }

  /** To the bin, as from the list. */
  async delete(id: string, actor: Actor): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const expense = await find(tx, id);
      await tx.expense.update({
        where: { id },
        data: {
          deletedAt: new Date(),
          deletedBy: actor.staff.name,
          version: { increment: 1 },
        },
      });
      await this.audit.write(tx, actor, {
        action: 'deleted',
        entity: asEntity(expense),
      });
    });
  }

  // ---- Every month ----

  async repeating() {
    const rows = await this.prisma.repeatingExpense.findMany({
      orderBy: [{ day: 'asc' }, { createdAt: 'asc' }],
    });
    return { items: rows.map(toRepeating) };
  }

  createRepeating(input: RepeatingCreate, actor: Actor) {
    return this.prisma.$transaction(async (tx) => {
      await assertKind(tx, input.category);
      const row = await tx.repeatingExpense.create({
        data: {
          id: newId('rep'),
          ...input,
          nextOn: nextOn(input, null),
          by: actor.staff.name,
        },
      });
      await this.audit.write(tx, actor, {
        action: 'created',
        entity: repeatingEntity(row),
      });
      return toRepeating(row);
    });
  }

  updateRepeating(
    id: string,
    { version, ...input }: RepeatingUpdate,
    actor: Actor,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.repeatingExpense.findUnique({ where: { id } });
      if (!before) throw repeatingNotFound();
      if (before.version !== version) throw versionConflict('expense');
      await assertKind(tx, input.category, before.category);
      const [after] = await tx.repeatingExpense.updateManyAndReturn({
        // Not while it is being added: what day comes next depends on that.
        where: { id, version, lastOn: before.lastOn },
        data: {
          ...input,
          nextOn: nextOn(input, before.lastOn),
          version: version + 1,
        },
      });
      if (!after) throw versionConflict('expense');
      await this.audit.write(tx, actor, {
        action: 'updated',
        entity: repeatingEntity(after),
        changes: changedFields(
          ['category', 'amount', 'day', 'active'],
          before,
          after,
        ),
      });
      return toRepeating(after);
    });
  }

  /** What it added stays. */
  async deleteRepeating(id: string, actor: Actor): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const row = await tx.repeatingExpense.findUnique({ where: { id } });
      if (!row) throw repeatingNotFound();
      await tx.repeatingExpense.deleteMany({ where: { id } });
      await this.audit.write(tx, actor, {
        action: 'deleted',
        entity: repeatingEntity(row),
      });
    });
  }

  /** Adds what is due, once each; after a stop, every day that was missed. */
  async addDue(): Promise<void> {
    const today = dhakaDay(new Date());
    for (;;) {
      const due = await this.prisma.repeatingExpense.findMany({
        where: { active: true, nextOn: { lte: today } },
      });
      if (due.length === 0) return;
      for (const { id, nextOn: day, ...row } of due)
        await this.prisma.$transaction(async (tx) => {
          if (day === null) return;
          const { count } = await tx.repeatingExpense.updateMany({
            where: { id, nextOn: day, active: true },
            data: { lastOn: day, nextOn: nextOccurrence(row.day, day, day) },
          });
          // Another worker was faster, or staff changed it just now.
          if (count === 0) return;
          const { category, amount, note, by } = row;
          await tx.expense.create({
            data: { id: newId('exp'), day, category, amount, note, by },
          });
        });
    }
  }
}

const repeatingNotFound = () => notFound('This expense does not exist.');

async function find(tx: Tx, id: string): Promise<Expense> {
  const expense = await tx.expense.findFirst({
    where: { id, deletedAt: null },
  });
  if (!expense) throw notFound('This expense does not exist.');
  return expense;
}

const nextOn = (
  { active, day }: Pick<RepeatingExpense, 'active' | 'day'>,
  lastOn: string | null,
) => (active ? nextOccurrence(day, dhakaDay(new Date()), lastOn) : null);

async function assertKind(tx: Tx, category: string, kept?: string) {
  if (!(await isListChoice(tx, 'expense-kinds', category, kept)))
    throw badChoice('category');
}
