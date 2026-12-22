import type { Prisma } from '../../generated/prisma/client.js';
import { money, skuId, toImage } from '../catalog/product-facts.js';

/** Everything an order page shows. */
export const orderRows = {
  lines: { orderBy: { position: 'asc' } },
  events: { orderBy: { id: 'asc' } },
} satisfies Prisma.OrderInclude;

export const adminOrderRows = {
  ...orderRows,
  notes: { orderBy: [{ at: 'desc' }, { id: 'desc' }] },
} satisfies Prisma.OrderInclude;

/** A row of a list. */
export const summaryRows = {
  lines: orderRows.lines,
} satisfies Prisma.OrderInclude;

export type FullOrder = Prisma.OrderGetPayload<{ include: typeof orderRows }>;
export type FullAdminOrder = Prisma.OrderGetPayload<{
  include: typeof adminOrderRows;
}>;
type OrderWithLines = Prisma.OrderGetPayload<{ include: typeof summaryRows }>;
type OrderRow = Prisma.OrderGetPayload<object>;
type OrderLineRow = FullOrder['lines'][number];

const statusOf = ({ status, money }: OrderRow) => ({
  delivery: status,
  money,
});

const itemCount = ({ lines }: Pick<OrderWithLines, 'lines'>) =>
  lines.reduce((sum, line) => sum + line.qty, 0);

const photoOf = ({ mediaId, src, alt, width, height }: OrderLineRow) =>
  toImage({ mediaId: mediaId ?? '', src, alt, width, height });

const courierOf = ({ courier, trackingNumber, trackingUrl }: OrderRow) =>
  courier && trackingNumber
    ? { courier, trackingNumber, url: trackingUrl }
    : null;

export const addressOf = (order: OrderRow) => ({
  name: order.name,
  phone: order.phone,
  email: order.email,
  divisionCode: order.divisionCode,
  districtCode: order.districtCode,
  area: order.area,
  street: order.street,
  note: order.note,
});

/** Where the parcel is, and nothing about who gets it or what is in it: for tracking. */
export const toTracking = (order: OrderRow & Pick<FullOrder, 'events'>) => ({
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
  })),
  address: addressOf(order),
  delivery: {
    zone: order.zone,
    zoneName: order.zoneName,
    etaDays: { min: order.etaMin, max: order.etaMax },
  },
  pricing: {
    subtotal: money(order.subtotal),
    delivery: money(order.deliveryFee),
    total: money(order.total),
  },
});

/** One of "My orders". */
export const toSummary = (order: OrderWithLines) => ({
  id: order.id,
  number: order.number,
  placedAt: order.placedAt.toISOString(),
  status: statusOf(order),
  itemCount: itemCount(order),
  image: photoOf(order.lines[0]!),
  total: money(order.total),
});

export const toAdminOrder = (order: FullAdminOrder) => ({
  ...toOrder(order),
  version: order.version,
  guest: order.userId === null,
  cancelReason: order.cancelReason,
  notes: order.notes.map(({ id, at, author, text }) => ({
    id,
    at: at.toISOString(),
    author,
    text,
  })),
});

/** A row of the console's list. */
export const toAdminRow = (order: OrderWithLines) => ({
  id: order.id,
  number: order.number,
  placedAt: order.placedAt.toISOString(),
  status: statusOf(order),
  customer: { name: order.name, phone: order.phone },
  itemCount: itemCount(order),
  total: money(order.total),
});
