import {
  newOrderEmail,
  newsEmail,
  newsSms,
  type OrderToTell,
} from '@src/modules/orders/order-message-texts.js';

const order = {
  id: 'ord_1',
  number: 'ET-12345678',
  name: 'Rahim <b>Uddin</b>',
  phone: '+8801712345678',
  street: 'House 1, Road 2',
  total: 208_050,
  paid: 0,
  money: 'due',
  zoneName: 'Inside Dhaka',
  courier: 'steadfast',
  courierInfo: { name: 'Steadfast' },
  trackingNumber: 'SF-9',
  trackingUrl: null,
} as OrderToTell;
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

  it('ask only for what is still open', () => {
    const paid = { ...order, paid: 208_050, money: 'prepaid' as const };
    expect(newsSms('confirmed', paid, SHOP)).toContain('nothing left to pay');
    const back = { ...order, paid: 50_000, money: 'nothing_due' as const };
    expect(newsSms('cancelled', back, SHOP)).toContain('send you back Tk 500');
    expect(newsSms('shipped', { ...order, courier: 'other' }, SHOP)).toContain(
      'with our courier',
    );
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
