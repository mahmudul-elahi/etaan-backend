import { districtName } from '../../core/geo/districts.js';
import type {
  Courier,
  Order,
  Payment,
  Prisma,
} from '../../generated/prisma/client.js';
import { money, skuId, toImage } from '../catalog/product-facts.js';
import { toCollect } from './order-money.js';

const courierInfo = { select: { name: true, trackingLink: true } } as const;

/** Everything an order page shows. */
export const orderRows = {
  lines: { orderBy: { position: 'asc' } },
  events: { orderBy: { id: 'asc' } },
  courierInfo,
} satisfies Prisma.OrderInclude;

const assignee = { select: { id: true, name: true } } as const;

export const adminOrderRows = {
  ...orderRows,
  assignee,
  customer: { select: { id: true, blocked: true } },
  notes: { orderBy: [{ at: 'desc' }, { id: 'desc' }] },
  calls: { orderBy: [{ at: 'desc' }, { id: 'desc' }] },
  payments: { orderBy: [{ at: 'desc' }, { id: 'desc' }] },
} satisfies Prisma.OrderInclude;

/** One of "My orders". */
export const summaryRows = {
  lines: orderRows.lines,
} satisfies Prisma.OrderInclude;

/** A row of the console's list. */
export const adminRows = {
  lines: orderRows.lines,
  assignee,
  courierInfo,
} satisfies Prisma.OrderInclude;

export type FullOrder = Prisma.OrderGetPayload<{ include: typeof orderRows }>;
export type FullAdminOrder = Prisma.OrderGetPayload<{
  include: typeof adminOrderRows;
}>;
type OrderWithLines = Prisma.OrderGetPayload<{ include: typeof summaryRows }>;
export type AdminOrderRow = Prisma.OrderGetPayload<{
  include: typeof adminRows;
}>;
type OrderLineRow = FullOrder['lines'][number];
type WithCourier = Order & {
  courierInfo: Pick<Courier, 'name' | 'trackingLink'> | null;
};

const statusOf = ({ status, money }: Order) => ({ delivery: status, money });

const itemCount = ({ lines }: Pick<OrderWithLines, 'lines'>) =>
  lines.reduce((sum, line) => sum + line.qty, 0);

const photoOf = ({ mediaId, src, alt, width, height }: OrderLineRow) =>
  toImage({ mediaId: mediaId ?? '', src, alt, width, height });

/** The courier's page about this parcel, made from its link; else the one staff typed. */
export const trackingUrlOf = ({
  courierInfo: courier,
  trackingNumber,
  trackingUrl,
}: Pick<WithCourier, 'courierInfo' | 'trackingNumber' | 'trackingUrl'>) =>
  courier?.trackingLink && trackingNumber
    ? courier.trackingLink.replace(
        '{number}',
        encodeURIComponent(trackingNumber),
      )
    : trackingUrl;

const courierOf = (order: WithCourier) => {
  const { courier, courierInfo: info, trackingNumber } = order;
  return courier && trackingNumber
    ? {
        courier,
        name: info?.name ?? courier,
        trackingNumber,
        url: trackingUrlOf(order),
      }
    : null;
};

export const addressOf = (order: Order) => ({
  name: order.name,
  phone: order.phone,
  email: order.email,
  divisionCode: order.divisionCode,
  districtCode: order.districtCode,
  area: order.area,
  street: order.street,
  note: order.note,
});

/** Null: none. "" is the code of one that staff gave. */
const discountOf = ({ discountCode: code, discount }: Order) =>
  code === null ? null : { code, amount: money(discount) };

/** Where the parcel is, and nothing about who gets it or what is in it: for tracking. */
export const toTracking = (order: WithCourier & Pick<FullOrder, 'events'>) => ({
  number: order.number,
  placedAt: order.placedAt.toISOString(),
  status: statusOf(order),
  timeline: order.events.map(({ status, at }) => ({
    status,
    at: at.toISOString(),
  })),
  courier: courierOf(order),
});

export const toOrder = (order: FullOrder) => ({
  id: order.id,
  ...toTracking(order),
  paymentMethod: order.paymentMethod,
  lines: order.lines.map((line) => ({
    id: line.id,
    ...toOrderLine(line),
  })),
  address: addressOf(order),
  delivery: {
    zone: order.zone,
    zoneName: order.zoneName,
    etaDays: { min: order.etaMin, max: order.etaMax },
  },
  pricing: {
    subtotal: money(order.subtotal),
    discount: discountOf(order),
    delivery: money(order.deliveryFee),
    total: money(order.total),
  },
  /** What the courier takes at the door. */
  toCollect: money(toCollect(order)),
});

export const toOrderLine = (line: OrderLineRow) => ({
  skuId: skuId(line.productId, line.colour, line.size),
  product: {
    id: line.productId,
    slug: line.slug,
    name: line.name,
    image: photoOf(line),
  },
  colour: { code: line.colour, name: line.colourName },
  size: { code: line.size, label: line.size },
  qty: line.qty,
  unitPrice: money(line.unitPrice),
  lineTotal: money(line.unitPrice * line.qty),
});

export const toSummary = (order: OrderWithLines) => ({
  id: order.id,
  number: order.number,
  placedAt: order.placedAt.toISOString(),
  status: statusOf(order),
  itemCount: itemCount(order),
  image: photoOf(order.lines[0]!),
  total: money(order.total),
});

export const toPayment = (payment: Payment) => ({
  id: payment.id,
  at: payment.at.toISOString(),
  direction: payment.direction,
  method: payment.method,
  amount: money(payment.amount),
  reference: payment.reference,
  by: payment.by,
  note: payment.note,
  reversalOf: payment.reversalOf,
});

/** What the desk knows of an order beside what the customer sees. */
const deskFieldsOf = (order: AdminOrderRow | FullAdminOrder) => ({
  source: order.source,
  tags: order.tags,
  assignee: order.assignee,
});

/** @param staffId who asks: only they may change their notes */
export const toAdminOrder = (
  order: FullAdminOrder,
  staffId: string,
  refused: number,
) => ({
  ...toOrder(order),
  ...deskFieldsOf(order),
  version: order.version,
  guest: order.userId === null,
  cancelReason: order.cancelReason,
  discountReason: order.discountReason,
  callAt: order.callAt?.toISOString() ?? null,
  customer: order.customer && { ...order.customer, refused },
  notes: order.notes.map(({ id, at, author, authorId, text }) => ({
    id,
    at: at.toISOString(),
    author,
    text,
    mine: authorId === staffId,
  })),
  calls: order.calls.map(({ id, at, author, result, callAt, note }) => ({
    id,
    at: at.toISOString(),
    author,
    result,
    callAt: callAt?.toISOString() ?? null,
    note,
  })),
  billing: {
    invoiceNumber: order.invoiceNumber,
    bin: order.invoiceBin,
    // Below 0 on record when a refund went out before the courier paid the shop.
    paid: money(Math.max(0, order.paid)),
    toCollect: money(toCollect(order)),
    vat:
      order.vatPercent !== null && order.vatAmount !== null
        ? { percent: order.vatPercent, amount: money(order.vatAmount) }
        : null,
    payments: order.payments.map(toPayment),
  },
});

export const toAdminRow = (order: AdminOrderRow) => ({
  id: order.id,
  number: order.number,
  placedAt: order.placedAt.toISOString(),
  status: statusOf(order),
  customer: { name: order.name, phone: order.phone },
  itemCount: itemCount(order),
  total: money(order.total),
  courier: order.courier,
  courierName: order.courierInfo?.name ?? null,
  district: districtName(order.districtCode),
  ...deskFieldsOf(order),
});

/** A row of the export: plain values, for a spreadsheet. */
export const toExportRow = (order: AdminOrderRow) => ({
  number: order.number,
  placedAt: order.placedAt.toISOString(),
  source: order.source,
  delivery: order.status,
  money: order.money,
  name: order.name,
  phone: order.phone,
  district: districtName(order.districtCode),
  area: order.area,
  street: order.street,
  note: order.note,
  items: order.lines
    .map(
      ({ qty, name, colourName, size }) =>
        `${qty} × ${name}, ${colourName}, ${size}`,
    )
    .join('; '),
  subtotal: money(order.subtotal),
  discount: money(order.discount),
  deliveryFee: money(order.deliveryFee),
  total: money(order.total),
  toCollect: money(toCollect(order)),
  courier: order.courierInfo?.name ?? null,
  trackingNumber: order.trackingNumber,
});
