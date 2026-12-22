import type { Order } from '@src/generated/prisma/client.js';
import {
  newOrderEmail,
  newsEmail,
  newsSms,
} from '@src/modules/orders/order-message-texts.js';

const order = {
  id: 'ord_1',
  number: 'ET-12345678',
  name: 'Rahim <b>Uddin</b>',
  phone: '+8801712345678',
  street: 'House 1, Road 2',
  total: 208_050,
  zoneName: 'Inside Dhaka',
  courier: 'steadfast',
  trackingNumber: 'SF-9',
  trackingUrl: null,
} as Order;
const SHOP = 'https://etaan.com';

describe('order messages', () => {
  it('fit one plain SMS each', () => {
    for (const news of ['confirmed', 'shipped', 'cancelled'] as const) {
      const text = newsSms(news, order, SHOP);
      expect(text).toContain(order.number);
      expect(text).toMatch(/^[\x20-\x7e]+$/);
      expect(text.length).toBeLessThanOrEqual(160);
    }
    expect(newsSms('confirmed', order, SHOP)).toContain('Tk 2,080.5');
  });

  it('link to the shop only when its address is known', () => {
    expect(newsSms('shipped', order, SHOP)).toContain(`${SHOP}/track`);
    expect(newsSms('shipped', order, undefined)).not.toContain('http');
  });

  it("don't let a name put markup in an email", () => {
    const { html } = newsEmail('shipped', order, SHOP);
    expect(html).toContain('&lt;b&gt;');
    expect(html).not.toContain('<b>');
  });

  it('tell the shop about an order without who and where', () => {
    const mail = newOrderEmail(order, 2, SHOP);
    expect(mail.text).toContain(`${SHOP}/admin/orders/ord_1`);
    expect(JSON.stringify(mail)).not.toMatch(/Rahim|01712|Road 2/);
  });
});
