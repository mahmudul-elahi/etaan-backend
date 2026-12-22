import { html } from '@nestjs/mail';
import type { RenderedMail } from '../../integrations/mail/mail.constants.js';
import type { Order } from '../../generated/prisma/client.js';
import type { Courier } from '../../generated/prisma/enums.js';

// What customers and the shop are told about an order. SMS stay in plain letters ("Tk", not the
// currency sign): one other character makes each SMS cost two or three.

/** What the customer hears about. */
export type OrderNews = 'confirmed' | 'shipped' | 'cancelled';

const COURIERS: Record<Courier, string> = {
  pathao: 'Pathao',
  steadfast: 'Steadfast',
  redx: 'RedX',
  paperfly: 'Paperfly',
  other: 'our courier',
};

const taka = (poisha: number) =>
  `Tk ${(poisha / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

const link = (storefront: string | undefined, path: string) =>
  storefront ? new URL(path, storefront).href : null;

export function newsSms(
  news: OrderNews,
  order: Order,
  storefront: string | undefined,
): string {
  const { number, total, courier, trackingNumber } = order;
  switch (news) {
    case 'confirmed':
      return `Etaan: your order ${number} is confirmed. Please pay ${taka(total)} in cash on delivery.`;
    case 'shipped': {
      const page = link(storefront, '/track');
      return `Etaan: your order ${number} is on its way with ${COURIERS[courier ?? 'other']}. Tracking number: ${trackingNumber}.${page ? ` Follow it: ${page}` : ''}`;
    }
    case 'cancelled':
      return `Etaan: your order ${number} is cancelled. There is nothing to pay.`;
  }
}

export function newsEmail(
  news: OrderNews,
  order: Order,
  storefront: string | undefined,
): RenderedMail {
  const { number, name, total, courier, trackingNumber, trackingUrl } = order;
  const page = link(storefront, '/track');
  const track = page ? { label: 'Track your order', href: page } : null;
  const { subject, lines, action } = {
    confirmed: {
      subject: `Your Etaan order ${number} is confirmed`,
      lines: [
        `We have confirmed your order ${number} and are getting it ready.`,
        `Please pay ${taka(total)} in cash when it arrives.`,
      ],
      action: track,
    },
    shipped: {
      subject: `Your Etaan order ${number} is on its way`,
      lines: [
        `Your order ${number} is on its way with ${COURIERS[courier ?? 'other']}.`,
        `The tracking number is ${trackingNumber}.`,
        `Please have ${taka(total)} ready in cash.`,
      ],
      action: trackingUrl
        ? { label: 'Follow the parcel', href: trackingUrl }
        : track,
    },
    cancelled: {
      subject: `Your Etaan order ${number} is cancelled`,
      lines: [
        `Your order ${number} is cancelled. There is nothing to pay.`,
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
