import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service.js';
import { newId } from '../../core/store-api/new-id.js';
import {
  badChoice,
  conflict,
  refused,
  StoreError,
  versionConflict,
} from '../../core/store-api/store-error.js';
import type {
  Order,
  OrderLine,
  Prisma,
} from '../../generated/prisma/client.js';
import { vatIn } from '../billing/invoices.js';
import { CatalogStore } from '../catalog/catalog.store.js';
import type { Catalog } from '../catalog/catalog.types.js';
import { pathsOf } from '../catalog/category-tree.js';
import { money } from '../catalog/product-facts.js';
import type { Settings } from '../content/content.schemas.js';
import { ShopSettingsService } from '../content/shop-settings.service.js';
import { isBlocked, refusedParcels } from '../customers/customer-records.js';
import {
  codeAmount,
  isDiscounted,
  scopeRows,
  subtotalOf,
  wholeTaka,
} from '../promotions/discount-rules.js';
import { AuditService, changedFields } from '../staff/audit.service.js';
import { RolesService } from '../staff/roles.service.js';
import { activeStaff } from '../staff/staff-accounts.service.js';
import { assertMay, may, type SignedInStaff } from '../staff/staff.guard.js';
import { moveStock } from '../stock/stock-moves.js';
import {
  AdminOrdersService,
  lockOrder,
  NEWEST_FIRST,
  orderEntity,
  orderNotFound,
  whereOf,
  writeNote,
} from './admin-orders.service.js';
import { deliveryTo } from './delivery.js';
import {
  assertAvailable,
  assertFlashLimits,
  deskLines,
  snapshotOf,
  type DeskLine,
} from './order-lines.js';
import { OrderMessagesService } from './order-messages.service.js';
import { moneyOf } from './order-money.js';
import { amountsFor, type Amounts } from './order-pricing.js';
import { addressOf, adminRows, toExportRow } from './order-views.js';
import {
  MAX_EXPORT_ROWS,
  type Call,
  type Labels,
  type LinesChange,
  type OrderCreate,
  type OrderFilters,
  type Quote,
  type StaffDiscount,
} from './order.schemas.js';
import { OrdersService, recordPhotos } from './orders.service.js';

type Tx = Prisma.TransactionClient;
type OrderWithLines = Order & { lines: OrderLine[] };
type GivenDiscount = Pick<StaffDiscount, 'kind' | 'value'>;

/** What staff may take off without `orders.discount`, percent of the items. */
const FREE_DISCOUNT = 10;

/** The items of an order as the log shows them. */
const itemsText = (
  lines: Pick<OrderLine, 'qty' | 'name' | 'colourName' | 'size'>[],
) =>
  lines.map(
    ({ qty, name, colourName, size }) =>
      `${qty} × ${name}, ${colourName}, ${size}`,
  );

/** Orders staff take by phone, on social media and in person, and how they follow them up. */
@Injectable()
export class OrderDeskService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogStore,
    private readonly settings: ShopSettingsService,
    private readonly orders: OrdersService,
    private readonly admin: AdminOrdersService,
    private readonly messages: OrderMessagesService,
    private readonly audit: AuditService,
    private readonly roles: RolesService,
  ) {}

  /** What it would cost now, and how many of each there are. Saves nothing. */
  async quote({ orderId, lines: wanted, districtCode, discount }: Quote) {
    const [catalog, setting, order] = await Promise.all([
      this.catalog.read(),
      this.settings.get('delivery'),
      orderId ? loadOrder(this.prisma, orderId) : null,
    ]);
    const lines = await deskLines(
      this.prisma,
      catalog,
      wanted,
      order?.lines ?? [],
      new Date(),
    );
    const { subtotal, off } = await this.discounted(
      this.prisma,
      catalog,
      lines,
      discount,
      order,
    );
    const priced =
      districtCode === null
        ? null
        : amountsFor(setting, districtCode, subtotal, off ?? undefined);
    return {
      lines: lines.map(({ skuId, price, qty, available }) => ({
        skuId,
        unitPrice: money(price),
        lineTotal: money(price * qty),
        available,
      })),
      pricing: {
        subtotal: money(subtotal),
        discount: off && { code: off.code, amount: money(off.discount) },
        delivery: priced && money(priced.deliveryFee),
        total: money(priced?.total ?? subtotal - (off?.discount ?? 0)),
      },
    };
  }

  /** Who has this number, and where their last order went. */
  async customer(phone: string) {
    const known = await this.prisma.customerPhone.findUnique({
      where: { phone },
      include: {
        customer: {
          include: { orders: { orderBy: NEWEST_FIRST, take: 1 } },
        },
      },
    });
    if (!known) return { customer: null };
    const { id, name, blocked, orders } = known.customer;
    const [last] = orders;
    return {
      customer: {
        id,
        name,
        orders: await this.prisma.order.count({ where: { customerId: id } }),
        refused: await refusedParcels(this.prisma, id),
        blocked,
        address: last ? addressOf(last) : null,
      },
    };
  }

  /** The shop's rules, whoever types it in: prices, stock, delivery and limits. */
  async create(input: OrderCreate, staff: SignedInStaff) {
    if (input.confirmed) assertMay(staff, 'orders.approve');
    const { address, discount, source } = input;
    const { delivery, checkout, invoice } = await this.rules();
    const id = await this.catalog.exclusive(async (tx, catalog) => {
      const now = new Date();
      if (await isBlocked(tx, address.phone))
        throw conflict('PHONE_BLOCKED', 'This number is blocked.');
      const lines = await deskLines(tx, catalog, input.lines, [], now);
      assertAvailable(lines);
      const { subtotal, off } = await this.discounted(
        tx,
        catalog,
        lines,
        discount,
        null,
      );
      assertDiscount(staff, subtotal, off?.discount ?? 0, 0);
      const amounts = amountsFor(
        delivery,
        address.districtCode,
        subtotal,
        off ?? undefined,
      );
      assertTotal(amounts, input.total);
      assertCodLimit(amounts.total, checkout);
      // There: `assertAvailable` found some of each.
      const sold = lines.map((line) => ({ ...line, sku: line.sku! }));
      await assertFlashLimits(tx, catalog, address.phone, sold, now);

      const order = await this.orders.create(tx, catalog, {
        source,
        by: staff.staff.name,
        address,
        paymentMethod: 'cod',
        delivery: deliveryTo(delivery, address.districtCode),
        lines: sold,
        amounts,
        discount: discount && { code: '', reason: discount.reason },
      });
      await this.catalog.markChanged(tx);
      if (input.note) await writeNote(tx, order.id, input.note, staff);
      if (input.checkoutId)
        await tx.checkout.updateMany({
          where: { id: input.checkoutId, status: 'open' },
          data: { result: 'ordered', resultBy: staff.staff.name },
        });
      await this.audit.write(tx, staff, {
        action: 'created',
        entity: orderEntity(order),
        changes: [
          { field: 'source', before: null, after: source },
          ...(discount
            ? changedFields(
                ['discount', 'discountReason'],
                { discount: null, discountReason: null },
                {
                  discount: amounts.discount,
                  discountReason: discount.reason,
                },
              )
            : []),
        ],
      });
      if (input.confirmed)
        await this.admin.step(tx, order, { to: 'confirmed' }, staff, invoice);
      return order.id;
    });
    await this.messages.send(id);
    return this.admin.one(id, staff);
  }

  /** Other items, or another number of them, until it is packed. Stock moves both ways at once. */
  async setLines(id: string, input: LinesChange, staff: SignedInStaff) {
    const { discount } = input;
    const { delivery, checkout } = await this.rules();
    await this.catalog.exclusive(async (tx, catalog) => {
      const now = new Date();
      const locked = await lockOrder(tx, id);
      if (locked.version !== input.version) throw versionConflict('order');
      if (locked.status !== 'placed' && locked.status !== 'confirmed')
        throw conflict('ORDER_PACKED', 'The parcel is packed already.');
      const order = await loadOrder(tx, id);
      const lines = await deskLines(tx, catalog, input.lines, order.lines, now);
      assertAvailable(lines);
      const { subtotal, off, discounted } = await this.discounted(
        tx,
        catalog,
        lines,
        discount,
        order,
      );
      if (discount)
        assertDiscount(
          staff,
          subtotal,
          off?.discount ?? 0,
          order.discountCode === '' ? order.discount : 0,
        );
      const amounts = amountsFor(
        delivery,
        order.districtCode,
        subtotal,
        off ?? undefined,
      );
      assertTotal(amounts, input.total);
      if (order.paid > amounts.total)
        throw refused('TOO_MUCH', 'More than this is paid already.');
      assertCodLimit(amounts.total - order.paid, checkout);

      const rows = lines.map(({ sku, was, qty, ...line }, position) => {
        const isFor = discounted?.[position] ?? null;
        return was
          ? { ...was, position, qty, discounted: isFor }
          : {
              orderId: id,
              position,
              ...snapshotOf(catalog, sku!, { ...line, qty, discounted: isFor }),
            };
      });
      await tx.orderLine.deleteMany({ where: { orderId: id } });
      await tx.orderLine.createMany({ data: rows });
      await recordPhotos(
        tx,
        id,
        rows.map(({ mediaId }) => ({ mediaId: mediaId ?? '' })),
      );
      const by = staff.staff.name;
      const kept = new Set(lines.flatMap(({ was }) => was?.id ?? []));
      const moves = [
        ...lines.map((line) => ({
          ...line,
          change: (line.was?.qty ?? 0) - line.qty,
        })),
        ...order.lines
          .filter((line) => !kept.has(line.id))
          .map((line) => ({ ...line, change: line.qty })),
      ];
      await moveStock(
        tx,
        moves.filter(({ change }) => change < 0),
        { reason: 'order', by, order },
      );
      await moveStock(
        tx,
        moves.filter(({ change }) => change > 0),
        { reason: 'cancelled', by, order },
      );
      await this.catalog.markChanged(tx);

      const after = await tx.order.update({
        where: { id },
        data: {
          ...amounts,
          discountCode: off?.code ?? null,
          discountId: off?.id ?? null,
          discountReason: discount?.reason ?? null,
          money: moneyOf(order.status, { ...amounts, paid: order.paid }),
          ...(order.vatPercent !== null && {
            vatAmount: vatIn(amounts.total, order.vatPercent),
          }),
          version: { increment: 1 },
        },
        include: { lines: true },
      });
      const shown = (of: OrderWithLines) => ({
        ...of,
        items: itemsText(of.lines),
      });
      await this.audit.write(tx, staff, {
        action: 'updated',
        entity: orderEntity(order),
        changes: changedFields(
          ['items', 'discount', 'discountReason', 'total'],
          shown(order),
          shown(after),
        ),
      });
    });
    return this.admin.one(id, staff);
  }

  /** What came of calling the customer. "Confirmed" confirms the order in the same step. */
  async addCall(id: string, call: Call, staff: SignedInStaff) {
    const { result, callAt, note } = call;
    const invoice = await this.admin.stepRules();
    await this.prisma.$transaction(async (tx) => {
      const order = await lockOrder(tx, id);
      const confirms = result === 'confirmed' && order.status === 'placed';
      if (confirms) assertMay(staff, 'orders.approve');
      await tx.orderCall.create({
        data: {
          id: newId('call'),
          orderId: id,
          author: staff.staff.name,
          result,
          callAt,
          note,
        },
      });
      // Nobody answered: the promise to call still stands.
      if (result !== 'no_answer')
        await tx.order.update({ where: { id }, data: { callAt } });
      await this.audit.write(tx, staff, {
        action: 'updated',
        entity: orderEntity(order),
        changes: [{ field: 'call', before: null, after: result }],
      });
      if (confirms)
        await this.admin.step(tx, order, { to: 'confirmed' }, staff, invoice);
    });
    await this.messages.send(id);
    return this.admin.one(id, staff);
  }

  async setLabels(
    id: string,
    { tags, assigneeId, version }: Labels,
    staff: SignedInStaff,
  ) {
    const people = await this.assignees();
    await this.prisma.$transaction(async (tx) => {
      const order = await lockOrder(tx, id);
      if (order.version !== version) throw versionConflict('order');
      const list = await tx.listEntry.findMany({
        where: { kind: 'order-tags', id: { in: tags } },
      });
      // A hidden tag is no choice any more, but whatever has it keeps it.
      const isChoice = (tag: string) =>
        order.tags.includes(tag) ||
        list.some((entry) => entry.id === tag && !entry.hidden);
      if (!tags.every(isChoice)) throw badChoice('tags');
      if (
        assigneeId !== null &&
        assigneeId !== order.assigneeId &&
        !people.items.some((person) => person.id === assigneeId)
      )
        throw badChoice('assigneeId');
      await tx.order.update({
        where: { id },
        data: { tags, assigneeId, version: { increment: 1 } },
      });
      await this.audit.write(tx, staff, {
        action: 'updated',
        entity: orderEntity(order),
        changes: [
          ...changedFields(['tags'], order, { tags }),
          ...(assigneeId === order.assigneeId
            ? []
            : [{ field: 'assignee', before: null, after: null }]),
        ],
      });
    });
    return this.admin.one(id, staff);
  }

  /** Active staff who may edit orders. */
  async assignees() {
    const staff = await this.prisma.staff.findMany({
      where: activeStaff,
      select: { id: true, name: true, role: true },
      orderBy: { name: 'asc' },
    });
    const allowed = new Set<string>();
    for (const role of new Set(staff.map((person) => person.role))) {
      const { permissions } = await this.roles.accessOf(role);
      if (permissions.includes('orders.edit')) allowed.add(role);
    }
    return {
      items: staff
        .filter(({ role }) => allowed.has(role))
        .map(({ id, name }) => ({ id, name })),
    };
  }

  async export(filters: OrderFilters, staff: SignedInStaff) {
    const orders = await this.prisma.order.findMany({
      where: whereOf(filters),
      include: adminRows,
      orderBy: NEWEST_FIRST,
      take: MAX_EXPORT_ROWS,
    });
    await this.audit.write(this.prisma, staff, {
      action: 'exported',
      entity: { type: 'order', id: 'export', label: `${orders.length} orders` },
    });
    return { items: orders.map(toExportRow) };
  }

  private async rules() {
    const [delivery, checkout, invoice] = await Promise.all([
      this.settings.get('delivery'),
      this.settings.get('checkout'),
      this.admin.stepRules(),
    ]);
    return { delivery, checkout, invoice };
  }

  /**
   * What comes off: what staff give, or else the code the customer used in the shop, worked out
   * again for these items. `discounted` says which of them that code is for: what was on the order
   * keeps what it had, whatever staff made of the code since.
   */
  private async discounted(
    tx: Tx,
    catalog: Catalog,
    lines: DeskLine[],
    given: GivenDiscount | null,
    order: Order | null,
  ) {
    const subtotal = subtotalOf(lines);
    if (given)
      return {
        subtotal,
        discounted: null,
        off: {
          id: undefined,
          code: '',
          discount:
            given.kind === 'percent'
              ? wholeTaka((subtotal * given.value) / 100)
              : Math.min(given.value, subtotal),
          freeDelivery: false,
        },
      };
    if (!order?.discountCode) return { subtotal, discounted: null, off: null };
    const { discountId, discountCode: code } = order;
    const rules = discountId
      ? await tx.discount.findUnique({
          where: { id: discountId },
          include: scopeRows,
        })
      : null;
    const discounted = lines.map(
      ({ was, sku, ...line }) =>
        was?.discounted ??
        (rules &&
          isDiscounted(rules, {
            ...line,
            categories: sku ? pathsOf(catalog, sku.product) : [],
          })),
    );
    return {
      subtotal,
      discounted,
      off: {
        id: rules?.id,
        code,
        discount: rules
          ? codeAmount(
              rules,
              lines.filter((_line, index) => discounted[index]),
            )
          : Math.min(order.discount, subtotal),
        freeDelivery: rules
          ? rules.kind === 'free_delivery'
          : order.deliverySaved > 0,
      },
    };
  }
}

async function loadOrder(db: Tx, id: string): Promise<OrderWithLines> {
  const order = await db.order.findUnique({
    where: { id },
    include: { lines: { orderBy: { position: 'asc' } } },
  });
  if (!order) throw orderNotFound();
  return order;
}

/** @param before what the order has off already, by someone who might */
function assertDiscount(
  staff: SignedInStaff,
  subtotal: number,
  discount: number,
  before: number,
): void {
  if (
    discount > (subtotal * FREE_DISCOUNT) / 100 &&
    discount > before &&
    !may(staff, 'orders.discount')
  )
    throw new StoreError(
      403,
      'DISCOUNT_TOO_HIGH',
      `At most ${FREE_DISCOUNT}% without more rights.`,
    );
}

function assertTotal({ total }: Amounts, told: number): void {
  if (total !== told)
    throw conflict('TOTAL_CHANGED', 'The total is another one now.', {
      total: money(total),
    });
}

function assertCodLimit(
  toPay: number,
  { codMaxAmount }: Settings['checkout'],
): void {
  if (toPay > codMaxAmount)
    throw conflict('COD_LIMIT', 'This is too much for cash on delivery.');
}
