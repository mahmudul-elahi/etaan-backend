import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service.js';
import { listOf, rowsOf } from '../../core/store-api/list-query.js';
import { newId } from '../../core/store-api/new-id.js';
import {
  badChoice,
  notFound,
  versionConflict,
} from '../../core/store-api/store-error.js';
import type { Prisma, Task } from '../../generated/prisma/client.js';
import type { TaskAbout } from '../../generated/prisma/enums.js';
import { ItemKinds } from '../items/item-kinds.js';
import { notify } from '../notifications/notify.js';
import { AuditService } from '../staff/audit.service.js';
import { activeStaff } from '../staff/staff-accounts.service.js';
import { may, type SignedInStaff } from '../staff/staff.guard.js';
import type { TaskCreate, TaskList, TaskUpdate } from './task.schemas.js';

type Tx = Prisma.TransactionClient;

const withPerson = {
  person: { select: { id: true, name: true } },
} satisfies Prisma.TaskInclude;
type FullTask = Prisma.TaskGetPayload<{ include: typeof withPerson }>;

/** Never its text: staff write names in it, and the log keeps what it is told. */
const asEntity = ({ id }: Task) => ({ type: 'task', id, label: 'Task' });

const OPEN = { deletedAt: null, doneAt: null } satisfies Prisma.TaskWhereInput;

/** What staff still have to do, and who does it. */
@Injectable()
export class TasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    kinds: ItemKinds,
  ) {
    kinds.register<Task>({
      kind: 'tasks',
      area: 'tasks',
      entityType: 'task',
      table: (tx) => tx.task,
      nameOf: ({ text }) => text,
      auditLabelOf: () => 'Task',
    });
  }

  async list({ view, kind, id, ...page }: TaskList, staff: SignedInStaff) {
    const mine = { ...OPEN, personId: staff.staff.id };
    const shown = view ?? (kind ? 'team' : 'mine');
    const where: Prisma.TaskWhereInput = {
      ...{ mine, team: OPEN, done: { deletedAt: null, doneAt: { not: null } } }[
        shown
      ],
      ...(kind && { aboutKind: kind, aboutId: id }),
    };
    const [tasks, total, mineOpen, teamOpen] = await Promise.all([
      this.prisma.task.findMany({
        where,
        include: withPerson,
        orderBy:
          shown === 'done'
            ? [{ doneAt: 'desc' }, { id: 'desc' }]
            : [
                { dueAt: { sort: 'asc', nulls: 'last' } },
                { createdAt: 'asc' },
                { id: 'asc' },
              ],
        ...rowsOf(page),
      }),
      this.prisma.task.count({ where }),
      this.prisma.task.count({ where: mine }),
      this.prisma.task.count({ where: OPEN }),
    ]);
    return {
      ...listOf(await this.view(tasks, staff), total, page),
      counts: { mine: mineOpen, team: teamOpen },
    };
  }

  async people() {
    return {
      items: await this.prisma.staff.findMany({
        where: activeStaff,
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
    };
  }

  async create({ about, ...input }: TaskCreate, staff: SignedInStaff) {
    const task = await this.prisma.$transaction(async (tx) => {
      await assertPerson(tx, input.personId);
      if (about) {
        const labels = await labelsOf(tx, about.kind, [about.id]);
        if (!labels.has(about.id)) throw badChoice('about');
      }
      const made = await tx.task.create({
        data: {
          id: newId('tsk'),
          ...input,
          aboutKind: about?.kind,
          aboutId: about?.id,
          by: staff.staff.name,
        },
        include: withPerson,
      });
      await tellPerson(tx, made, staff);
      await this.audit.write(tx, staff, {
        action: 'created',
        entity: asEntity(made),
      });
      return made;
    });
    return this.show(task, staff);
  }

  async update(
    id: string,
    { version, ...input }: TaskUpdate,
    staff: SignedInStaff,
  ) {
    const task = await this.prisma.$transaction(async (tx) => {
      const before = await find(tx, id);
      if (before.version !== version) throw versionConflict('task');
      if (input.personId !== before.personId)
        await assertPerson(tx, input.personId);
      const { count } = await tx.task.updateMany({
        where: { id, version, deletedAt: null },
        data: {
          ...input,
          version: version + 1,
          // Another time: they are told again.
          ...(input.dueAt?.getTime() !== before.dueAt?.getTime() && {
            remindedAt: null,
          }),
        },
      });
      if (count === 0) throw versionConflict('task');
      const after = await find(tx, id);
      if (after.personId !== before.personId)
        await tellPerson(tx, after, staff);
      await this.audit.write(tx, staff, {
        action: 'updated',
        entity: asEntity(after),
        changes: (['text', 'dueAt', 'personId'] as const)
          .filter((field) => String(before[field]) !== String(after[field]))
          .map((field) => ({ field, before: null, after: null })),
      });
      return after;
    });
    return this.show(task, staff);
  }

  async setDone(id: string, done: boolean, staff: SignedInStaff) {
    const task = await this.prisma.$transaction(async (tx) => {
      const before = await find(tx, id);
      if ((before.doneAt !== null) === done) return before;
      const after = await tx.task.update({
        where: { id },
        data: {
          doneAt: done ? new Date() : null,
          version: { increment: 1 },
        },
        include: withPerson,
      });
      await this.audit.write(tx, staff, {
        action: 'updated',
        entity: asEntity(after),
        changes: [
          {
            field: 'done',
            before: done ? 'no' : 'yes',
            after: done ? 'yes' : 'no',
          },
        ],
      });
      return after;
    });
    return this.show(task, staff);
  }

  /** Rings for the tasks whose time has come, once each. */
  async remind(): Promise<void> {
    const due = await this.prisma.task.findMany({
      where: { ...OPEN, remindedAt: null, dueAt: { lte: new Date() } },
      take: 500,
    });
    for (const { id, personId, text } of due)
      await this.prisma.$transaction(async (tx) => {
        const { count } = await tx.task.updateMany({
          where: { ...OPEN, id, remindedAt: null },
          data: { remindedAt: new Date() },
        });
        if (count > 0)
          await notify(tx, {
            kind: 'task',
            targetId: id,
            label: text,
            staffId: personId,
          });
      });
  }

  private async show(task: FullTask, staff: SignedInStaff) {
    const [shown] = await this.view([task], staff);
    return shown!;
  }

  private async view(tasks: FullTask[], staff: SignedInStaff) {
    const labels = new Map<TaskAbout, Map<string, string>>();
    for (const kind of new Set(tasks.flatMap((task) => task.aboutKind ?? [])))
      labels.set(
        kind,
        await labelsOf(
          this.prisma,
          kind,
          tasks.flatMap(({ aboutKind, aboutId }) =>
            aboutKind === kind && aboutId ? [aboutId] : [],
          ),
        ),
      );
    const labelOf = (kind: TaskAbout, id: string) =>
      // Who a customer is, only for those who may see customers.
      kind === 'customers' && !may(staff, 'customers.view')
        ? 'Customer'
        : (labels.get(kind)?.get(id) ?? '');
    return tasks.map((task) => ({
      id: task.id,
      text: task.text,
      dueAt: task.dueAt?.toISOString() ?? null,
      person: task.person,
      by: task.by,
      about:
        task.aboutKind && task.aboutId
          ? {
              kind: task.aboutKind,
              id: task.aboutId,
              label: labelOf(task.aboutKind, task.aboutId),
            }
          : null,
      doneAt: task.doneAt?.toISOString() ?? null,
      version: task.version,
    }));
  }
}

async function find(tx: Tx, id: string): Promise<FullTask> {
  const task = await tx.task.findFirst({
    where: { id, deletedAt: null },
    include: withPerson,
  });
  if (!task) throw notFound('This task does not exist.');
  return task;
}

async function assertPerson(tx: Tx, id: string) {
  if ((await tx.staff.count({ where: { id, ...activeStaff } })) === 0)
    throw badChoice('personId');
}

/** Not those who gave it to themselves. Only this person sees it, so it can hold the text. */
async function tellPerson(
  tx: Tx,
  { id, personId, text }: Task,
  { staff }: SignedInStaff,
): Promise<void> {
  if (personId !== staff.id)
    await notify(tx, {
      kind: 'task',
      targetId: id,
      label: text,
      staffId: personId,
    });
}

/** An order's number, or a name. */
async function labelsOf(
  db: Tx,
  kind: TaskAbout,
  ids: string[],
): Promise<Map<string, string>> {
  const where = { id: { in: ids } };
  const rows =
    kind === 'orders'
      ? (
          await db.order.findMany({ where, select: { id: true, number: true } })
        ).map(({ id, number }) => ({ id, name: number }))
      : kind === 'products'
        ? await db.product.findMany({ where, select: { id: true, name: true } })
        : await db.customer.findMany({
            where,
            select: { id: true, name: true },
          });
  return new Map(rows.map(({ id, name }) => [id, name]));
}
