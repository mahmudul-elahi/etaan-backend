import { html } from '@nestjs/mail';
import type { RenderedMail } from '../../integrations/mail/mail.constants.js';
import type { Order } from '../../generated/prisma/client.js';
import { toCollect } from './order-money.js';

// What customers and the shop are told about an order. SMS stay in plain letters ("Tk", not the
// currency sign): one other character makes each SMS cost two or three.

/** What the customer hears about. */
export type OrderNews = 'confirmed' | 'shipped' | 'cancelled';

/** An order with the name of its courier. */
export type OrderToTell = Order & { courierInfo?: { name: string } | null };

const courierName = ({ courier, courierInfo }: OrderToTell) =>
  courier === 'other' || !courierInfo ? 'our courier' : courierInfo.name;

const taka = (poisha: number) =>
  `Tk ${(poisha / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

const link = (storefront: string | undefined, path: string) =>
  storefront ? new URL(path, storefront).href : null;

export function newsSms(
  news: OrderNews,
  order: OrderToTell,
  storefront: string | undefined,
): string {
  const { number, trackingNumber } = order;
  const due = toCollect(order);
  switch (news) {
    case 'confirmed':
      return `Etaan: your order ${number} is confirmed. ${due > 0 ? `Please pay ${taka(due)} in cash on delivery.` : 'There is nothing left to pay.'}`;
    case 'shipped': {
      const page = link(storefront, '/track');
      return `Etaan: your order ${number} is on its way with ${courierName(order)}. Tracking number: ${trackingNumber}.${page ? ` Follow it: ${page}` : ''}`;
    }
    case 'cancelled':
      return `Etaan: your order ${number} is cancelled. ${order.paid > 0 ? `We will send you back ${taka(order.paid)}.` : 'There is nothing to pay.'}`;
  }
}

export function newsEmail(
  news: OrderNews,
  order: OrderToTell,
  storefront: string | undefined,
): RenderedMail {
  const { number, name, trackingNumber, trackingUrl } = order;
  const due = toCollect(order);
  const page = link(storefront, '/track');
  const track = page ? { label: 'Track your order', href: page } : null;
  const { subject, lines, action } = {
    confirmed: {
      subject: `Your Etaan order ${number} is confirmed`,
      lines: [
        `We have confirmed your order ${number} and are getting it ready.`,
        due > 0
          ? `Please pay ${taka(due)} in cash when it arrives.`
          : 'There is nothing left to pay.',
      ],
      action: track,
    },
    shipped: {
      subject: `Your Etaan order ${number} is on its way`,
      lines: [
        `Your order ${number} is on its way with ${courierName(order)}.`,
        `The tracking number is ${trackingNumber}.`,
        due > 0
          ? `Please have ${taka(due)} ready in cash.`
          : 'There is nothing left to pay.',
      ],
      action: trackingUrl
        ? { label: 'Follow the parcel', href: trackingUrl }
        : track,
    },
    cancelled: {
      subject: `Your Etaan order ${number} is cancelled`,
      lines: [
        order.paid > 0
          ? `Your order ${number} is cancelled. We will send you back the ${taka(order.paid)} you paid.`
          : `Your order ${number} is cancelled. There is nothing to pay.`,
        'If you did not expect this, please contact us.',
      ],
      action: null,
    },
  }[news];
  return render(subject, [`Hello ${name},`, ...lines], action);
}

/** To the shop: enough to act on, without the customer's name, phone or full address. */
export const newOrderEmail = (
  order: Order,
  pieces: number,
  storefront: string | undefined,
): RenderedMail => {
  const page = link(storefront, `/admin/orders/${order.id}`);
  return render(
    `New order ${order.number}: ${taka(order.total)}`,
    [
      `Order ${order.number} was placed: ${pieces} ${pieces === 1 ? 'piece' : 'pieces'}, ${taka(order.total)}, cash on delivery.`,
      `It goes to ${order.zoneName}.`,
    ],
    page ? { label: 'Open the order', href: page } : null,
  );
};

function render(
  subject: string,
  lines: string[],
  action: { label: string; href: string } | null,
): RenderedMail {
  return {
    subject,
    text: [
      ...lines,
      ...(action ? [`${action.label}: ${action.href}`] : []),
    ].join('\n\n'),
    html: html`${lines.map((text) => html`<p>${text}</p>`)}${
      action ? html`<p><a href="${action.href}">${action.label}</a></p>` : ''
    }`.value,
  };
}
