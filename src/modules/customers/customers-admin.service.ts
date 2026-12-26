import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service.js';
import { listOf, rowsOf } from '../../core/store-api/list-query.js';
import { newId } from '../../core/store-api/new-id.js';
import {
  conflict,
  forbidden,
  notFound,
  versionConflict,
} from '../../core/store-api/store-error.js';
import type { Customer, Order, Prisma } from '../../generated/prisma/client.js';
import { money } from '../catalog/product-facts.js';
import { NEWEST_FIRST } from '../orders/admin-orders.service.js';
import { addressOf, adminRows, toAdminRow } from '../orders/order-views.js';
import { AuditService, changedFields } from '../staff/audit.service.js';
import type { SignedInStaff } from '../staff/staff.guard.js';
import { addCustomer, lockPhone } from './customer-records.js';
import {
  countCustomers,
  findCustomers,
  statsOf,
  type CustomerStats,
} from './customer-stats.js';
import type {
  Block,
  CustomerCreate,
  CustomerFilters,
  CustomerList,
  CustomerUpdate,
} from './customer.schemas.js';

type Tx = Prisma.TransactionClient;

const RECENT_ORDERS = 10;
const ADDRESSES = 5;
/** Far enough back to find five different addresses. */
const ORDERS_WITH_ADDRESSES = 50;

export const customerNotFound = () => notFound('This customer does not exist.');

/** The name is what staff look for in the log; erasing a customer takes it out again. */
export const customerEntity = ({
  id,
  name,
}: Pick<Customer, 'id' | 'name'>) => ({
  type: 'customer',
  id,
  label: name,
});

const toRow = (stats: CustomerStats) => ({
  id: stats.id,
  name: stats.name,
  phone: stats.phone,
  orders: stats.orders,
  spent: money(stats.spent),
  refused: stats.refused,
  lastOrderAt: stats.lastOrderAt?.toISOString() ?? null,
  blocked: stats.blocked,
  group: stats.group,
  tags: stats.tags,
});

/** The newest different ones; an order that was blanked has none. */
function addressesOf(orders: Order[]) {
  const seen = new Set<string>();
  return orders
    .filter(({ street }) => street !== '')
    .map(addressOf)
    .filter(({ districtCode, area, street }) => {
      const key = [districtCode, area, street].join('|').toLocaleLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, ADDRESSES);
}

/** One change to a customer at a time. */
export async function lockCustomer(tx: Tx, id: string): Promise<Customer> {
  await tx.$queryRaw`SELECT 1 FROM "Customer" WHERE "id" = ${id} FOR UPDATE`;
  const customer = await tx.customer.findUnique({ where: { id } });
  if (!customer) throw customerNotFound();
  return customer;
}

/** Customers as staff see them: one for each phone number that ever ordered. */
@Injectable()
export class CustomersAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list({ page, pageSize, ...filters }: CustomerList) {
    const [rows, total] = await Promise.all([
      findCustomers(this.prisma, filters, rowsOf({ page, pageSize })),
      countCustomers(this.prisma, filters),
    ]);
    return listOf(rows.map(toRow), total, { page, pageSize });
  }

  /** All of them, for a file. That it was made is in the audit log, not who was in it. */
  async export(filters: CustomerFilters, staff: SignedInStaff) {
    const rows = await findCustomers(this.prisma, filters, {
      skip: 0,
      take: null,
    });
    await this.audit.write(this.prisma, staff, {
      action: 'exported',
      entity: {
        type: 'customer',
        id: 'export',
        label: `${rows.length} customers`,
      },
    });
    return { items: rows.map((row) => ({ ...toRow(row), email: row.email })) };
  }

  async one(id: string, { staff }: SignedInStaff) {
    const [customer, stats, recent, orders] = await Promise.all([
      this.prisma.customer.findUnique({
        where: { id },
        include: { notes: { orderBy: [{ at: 'desc' }, { id: 'desc' }] } },
      }),
      statsOf(this.prisma, id),
      this.prisma.order.findMany({
        where: { customerId: id },
        include: adminRows,
        orderBy: NEWEST_FIRST,
        take: RECENT_ORDERS,
      }),
      this.prisma.order.findMany({
        where: { customerId: id },
        orderBy: NEWEST_FIRST,
        take: ORDERS_WITH_ADDRESSES,
      }),
    ]);
    if (!customer || !stats) throw customerNotFound();
    return {
      ...toRow(stats),
      version: customer.version,
      email: customer.email,
      firstOrderAt: stats.firstOrderAt?.toISOString() ?? null,
      blockedReason: customer.blockedReason,
      addresses: addressesOf(orders),
      recentOrders: recent.map(toAdminRow),
      notes: customer.notes.map(
        ({ id: noteId, at, author, authorId, text }) => ({
          id: noteId,
          at: at.toISOString(),
          author,
          text,
          mine: authorId === staff.id,
        }),
      ),
    };
  }

  async create(input: CustomerCreate, staff: SignedInStaff) {
    const { id } = await this.prisma.$transaction(async (tx) => {
      const { tags, ...person } = input;
      await lockPhone(tx, person.phone);
      const known = await tx.customerPhone.findUnique({
        where: { phone: person.phone },
      });
      if (known)
        throw conflict('PHONE_TAKEN', 'A customer has this number already.', {
          id: known.customerId,
        });
      const customer = await addCustomer(tx, person, { nameFixed: true, tags });
      await this.audit.write(tx, staff, {
        action: 'created',
        entity: customerEntity(customer),
      });
      return customer;
    });
    return this.one(id, staff);
  }

  update(
    id: string,
    { version, ...input }: CustomerUpdate,
    staff: SignedInStaff,
  ) {
    return this.change(id, version, staff, async (tx, before) => {
      const after = await tx.customer.update({
        where: { id },
        data: {
          ...input,
          // From now on their orders don't change it.
          nameFixed: before.nameFixed || input.name !== before.name,
          version: version + 1,
        },
      });
      await this.audit.write(tx, staff, {
        action: 'updated',
        entity: customerEntity(after),
        changes: [
          // Which fields: never what was or is in them.
          ...(['name', 'email'] as const)
            .filter((field) => before[field] !== after[field])
            .map((field) => ({ field, before: null, after: null })),
          ...changedFields(['tags'], before, after),
        ],
      });
    });
  }

  /** The shop takes no new orders from a blocked number; what is on its way goes on. */
  block(id: string, { blocked, reason, version }: Block, staff: SignedInStaff) {
    return this.change(id, version, staff, async (tx, customer) => {
      await tx.customer.update({
        where: { id },
        data: {
          blocked,
          blockedReason: blocked ? reason : null,
          version: version + 1,
        },
      });
      await this.audit.write(tx, staff, {
        action: blocked ? 'blocked' : 'unblocked',
        entity: customerEntity(customer),
      });
    });
  }

  /** Doesn't raise the version: a note never stands in the way of someone's change. */
  async addNote(id: string, text: string, staff: SignedInStaff) {
    await this.prisma.$transaction(async (tx) => {
      const customer = await lockCustomer(tx, id);
      await tx.customerNote.create({
        data: {
          id: newId('note'),
          customerId: id,
          author: staff.staff.name,
          authorId: staff.staff.id,
          text,
        },
      });
      await this.audit.write(tx, staff, {
        action: 'addedNote',
        entity: customerEntity(customer),
      });
    });
    return this.one(id, staff);
  }

  /** Only by the one who wrote it. A deleted note is gone for good. */
  async changeNote(
    id: string,
    noteId: string,
    text: string | null,
    staff: SignedInStaff,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const note = await tx.customerNote.findFirst({
        where: { id: noteId, customerId: id },
        include: { customer: true },
      });
      if (!note) throw notFound('This note does not exist.');
      if (note.authorId !== staff.staff.id) throw forbidden();
      const where = { id: noteId };
      if (text === null) await tx.customerNote.delete({ where });
      else await tx.customerNote.update({ where, data: { text } });
      await this.audit.write(tx, staff, {
        action: text === null ? 'deleted' : 'updated',
        entity: customerEntity(note.customer),
        changes: [{ field: 'note', before: null, after: null }],
      });
    });
  }

  private async change(
    id: string,
    version: number,
    staff: SignedInStaff,
    work: (tx: Tx, customer: Customer) => Promise<void>,
  ) {
    await this.prisma.$transaction(async (tx) => {
      const customer = await lockCustomer(tx, id);
      if (customer.version !== version) throw versionConflict('customer');
      await work(tx, customer);
    });
    return this.one(id, staff);
  }
}
