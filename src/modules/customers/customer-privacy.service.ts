import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service.js';
import {
  conflict,
  notFound,
  versionConflict,
} from '../../core/store-api/store-error.js';
import { Prisma, type Customer } from '../../generated/prisma/client.js';
import { FINISHED } from '../orders/order-moves.js';
import { AuditService } from '../staff/audit.service.js';
import type { SignedInStaff } from '../staff/staff.guard.js';
import { phoneHash } from './customer-records.js';
import { MAX_TAGS, type Join } from './customer.schemas.js';
import {
  customerEntity,
  customerNotFound,
  CustomersAdminService,
  lockCustomer,
} from './customers-admin.service.js';

type Tx = Prisma.TransactionClient;

/**
 * What erasing a customer blanks in what stays: change it here when a lawyer says that invoices
 * must keep a name. The rows that are only about the person (the customer, their notes, unfinished
 * checkouts, tasks about them and their orders) are deleted. Items, amounts, dates and the district always stay.
 */
const BLANK = {
  order: {
    name: '',
    phone: '',
    email: null,
    area: '',
    street: '',
    note: '',
    // Nobody opens it as the person or on the device it was placed with any more.
    userId: null,
    sessionHash: null,
  } satisfies Prisma.OrderUncheckedUpdateManyInput,
  orderNote: { text: '' },
  orderCall: { note: '' },
  orderMessage: { recipient: '', subject: '', text: '', html: '' },
  payment: { note: null },
  returnCase: { note: '', refundNumber: null, cancelReason: null },
  checkout: { address: Prisma.DbNull, phone: null, verifiedPhone: null },
};
/** What stands in the audit log instead. */
const GONE = '…';

const openOrders = () =>
  conflict('OPEN_ORDERS', 'An order of this customer is not finished.');

/** What only the owner may do with a customer's data: erase it, or join two records. */
@Injectable()
export class CustomerPrivacyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly customers: CustomersAdminService,
    private readonly audit: AuditService,
  ) {}

  /** Can't be undone. Blocked numbers stay blocked, by a hash only. */
  async erase(
    id: string,
    version: number,
    staff: SignedInStaff,
  ): Promise<void> {
    await this.prisma.$transaction(
      async (tx) => {
        const customer = await lockCustomer(tx, id);
        if (customer.version !== version) throw versionConflict('customer');
        await assertFinished(tx, id);
        const phones = (
          await tx.customerPhone.findMany({ where: { customerId: id } })
        ).map(({ phone }) => phone);
        const orders = await tx.order.findMany({
          where: { customerId: id },
          select: { id: true, name: true, email: true },
        });
        const orderIds = orders.map((order) => order.id);
        const returns = await tx.returnCase.findMany({
          where: { orderId: { in: orderIds } },
          select: { id: true },
        });

        await blankAuditLog(tx, {
          entityIds: [id, ...orderIds, ...returns.map((entry) => entry.id)],
          names: [customer.name, ...orders.map(({ name }) => name)],
          // Nobody else has these: they go wherever they are.
          contacts: [
            ...phones,
            ...[customer.email, ...orders.map(({ email }) => email)].flatMap(
              (email) => email ?? [],
            ),
          ],
        });
        const ofOrders = { where: { orderId: { in: orderIds } } };
        await tx.orderNote.updateMany({ ...ofOrders, data: BLANK.orderNote });
        await tx.orderCall.updateMany({ ...ofOrders, data: BLANK.orderCall });
        await tx.orderMessage.updateMany({
          ...ofOrders,
          data: BLANK.orderMessage,
        });
        await tx.payment.updateMany({ ...ofOrders, data: BLANK.payment });
        await tx.returnCase.updateMany({ ...ofOrders, data: BLANK.returnCase });
        await tx.checkout.deleteMany({
          where: { status: 'open', phone: { in: phones } },
        });
        await tx.checkout.updateMany({
          where: {
            OR: [
              { phone: { in: phones } },
              { order: { id: { in: orderIds } } },
            ],
          },
          data: BLANK.checkout,
        });
        await tx.order.updateMany({
          where: { id: { in: orderIds } },
          data: { ...BLANK.order, version: { increment: 1 } },
        });
        const tasks = await tx.task.findMany({
          where: {
            OR: [
              { aboutKind: 'customers', aboutId: id },
              { aboutKind: 'orders', aboutId: { in: orderIds } },
            ],
          },
          select: { id: true },
        });
        const taskIds = tasks.map((task) => task.id);
        await tx.task.deleteMany({ where: { id: { in: taskIds } } });
        // The bell shows the text of a task.
        await tx.notification.deleteMany({
          where: { kind: 'task', targetId: { in: taskIds } },
        });
        if (customer.blocked)
          await tx.blockedPhone.createMany({
            data: phones.map((phone) => ({ hash: phoneHash(phone) })),
            skipDuplicates: true,
          });
        await tx.customer.delete({ where: { id } });
        await this.audit.write(tx, staff, {
          action: 'erased',
          entity: { type: 'customer', id, label: GONE },
        });
      },
      { timeout: 20_000 },
    );
  }

  /** The other record of the same person, before the two become one. */
  async joinPreview(id: string, phone: string) {
    const known = await this.prisma.customerPhone.findUnique({
      where: { phone },
      include: {
        customer: { include: { _count: { select: { orders: true } } } },
      },
    });
    if (!known) throw notFound('Nobody has this number.');
    if (known.customerId === id) throw same();
    const { customer } = known;
    return {
      id: customer.id,
      name: customer.name,
      phone: customer.phone,
      orders: customer._count.orders,
      version: customer.version,
    };
  }

  /** Everything of the other record moves here; orders of either number belong here from now on. */
  async join(
    id: string,
    { otherId, otherVersion, version }: Join,
    staff: SignedInStaff,
  ) {
    if (otherId === id) throw same();
    await this.prisma.$transaction(async (tx) => {
      // Always in the same order, so two joins never wait for each other.
      const locked = new Map<string, Customer>();
      for (const key of [id, otherId].sort())
        locked.set(key, await lockCustomer(tx, key));
      const [customer, other] = [locked.get(id), locked.get(otherId)];
      if (!customer || !other) throw customerNotFound();
      if (customer.version !== version || other.version !== otherVersion)
        throw versionConflict('customer');
      await assertFinished(tx, otherId);
      const from = { where: { customerId: otherId }, data: { customerId: id } };
      await tx.order.updateMany(from);
      await tx.customerPhone.updateMany(from);
      await tx.customerNote.updateMany(from);
      await tx.task.updateMany({
        where: { aboutKind: 'customers', aboutId: otherId },
        data: { aboutId: id },
      });
      // So that erasing the person later finds these too.
      await tx.auditEntry.updateMany({
        where: { entityType: 'customer', entityId: otherId },
        data: { entityId: id },
      });
      await tx.customer.update({
        where: { id },
        data: {
          email: customer.email ?? other.email,
          tags: joinTags(customer.tags, other.tags),
          // Joining is no way around a block.
          blocked: customer.blocked || other.blocked,
          blockedReason: customer.blockedReason ?? other.blockedReason,
          version: version + 1,
        },
      });
      await tx.customer.delete({ where: { id: otherId } });
      await this.audit.write(tx, staff, {
        action: 'joined',
        entity: customerEntity(customer),
      });
    });
    return this.customers.one(id, staff);
  }
}

const same = () => conflict('SAME', 'This number is theirs already.');

function joinTags(own: string[], others: string[]): string[] {
  const known = own.map((tag) => tag.toLocaleLowerCase());
  return [
    ...own,
    ...others.filter((tag) => !known.includes(tag.toLocaleLowerCase())),
  ].slice(0, MAX_TAGS);
}

async function assertFinished(tx: Tx, customerId: string): Promise<void> {
  const open = await tx.order.count({
    where: {
      customerId,
      OR: [
        { status: { notIn: [...FINISHED] } },
        { returns: { some: { status: { notIn: ['done', 'cancelled'] } } } },
      ],
    },
  });
  if (open > 0) throw openOrders();
}

/**
 * Takes the person out of the texts of the audit log: their name in entries about them and their
 * orders (others may have the same name), their phone numbers and emails everywhere.
 */
async function blankAuditLog(
  tx: Tx,
  {
    entityIds,
    names,
    contacts,
  }: { entityIds: string[]; names: string[]; contacts: string[] },
): Promise<void> {
  // "+88017…" is also written 88017… and 017….
  const written = contacts.flatMap((contact) =>
    contact.startsWith('+88')
      ? [contact, contact.slice(1), contact.slice(3)]
      : [contact],
  );
  const everywhere = written.map(
    (text) =>
      Prisma.sql`("entityLabel" ILIKE ${`%${text.replace(/[\\%_]/g, '\\$&')}%`}
      OR "changes"::text ILIKE ${`%${text.replace(/[\\%_]/g, '\\$&')}%`})`,
  );
  const entries = await tx.$queryRaw<
    { id: string; entityId: string; entityLabel: string; changes: unknown }[]
  >`
    SELECT "id", "entityId", "entityLabel", "changes" FROM "AuditEntry"
    WHERE "entityId" = ANY(${entityIds})
      ${everywhere.length > 0 ? Prisma.sql`OR ${Prisma.join(everywhere, ' OR ')}` : Prisma.empty}`;
  // The longest first: "Rahim Uddin" before "Rahim".
  const longest = (texts: string[]) =>
    [...new Set(texts.filter(Boolean))].sort((a, b) => b.length - a.length);
  const blank = (text: string, needles: string[]) =>
    needles.reduce(
      (left, needle) =>
        left.replace(
          new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu'),
          GONE,
        ),
      text,
    );
  for (const { id, entityId, entityLabel, changes } of entries) {
    const needles = longest(
      entityIds.includes(entityId) ? [...written, ...names] : written,
    );
    // Texts only: a name may be a word of the JSON itself.
    const cleaned = (changes as Record<string, string | null>[]).map((change) =>
      Object.fromEntries(
        Object.entries(change).map(([key, value]) => [
          key,
          key === 'field' || value === null ? value : blank(value, needles),
        ]),
      ),
    );
    const label = blank(entityLabel, needles);
    if (
      label !== entityLabel ||
      JSON.stringify(cleaned) !== JSON.stringify(changes)
    )
      await tx.auditEntry.update({
        where: { id },
        data: { entityLabel: label, changes: cleaned },
      });
  }
}
