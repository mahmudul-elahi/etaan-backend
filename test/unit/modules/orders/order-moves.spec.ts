import { DeliveryStatus } from '@src/generated/prisma/enums.js';
import {
  bringsStockBack,
  canMove,
  moneyAfter,
  permissionFor,
} from '@src/modules/orders/order-moves.js';

const all = Object.values(DeliveryStatus);

describe('order moves', () => {
  it('allow these steps and no others', () => {
    const allowed = all.flatMap((from) =>
      all.filter((to) => canMove(from, to)).map((to) => `${from} > ${to}`),
    );
    expect(allowed.sort()).toEqual(
      [
        'placed > confirmed',
        'placed > cancelled',
        'confirmed > packed',
        'confirmed > cancelled',
        'packed > shipped',
        'packed > cancelled',
        'shipped > delivered',
        'shipped > delivery_failed',
        'delivery_failed > shipped',
        'delivery_failed > returned',
      ].sort(),
    );
  });

  it('bring stock back only on a step that ends the order', () => {
    for (const status of all.filter(bringsStockBack))
      expect(all.some((to) => canMove(status, to))).toBe(false);
  });

  it('need the right permission', () => {
    expect(permissionFor('placed', 'confirmed')).toBe('orders.approve');
    expect(permissionFor('placed', 'cancelled')).toBe('orders.edit');
    expect(permissionFor('packed', 'cancelled')).toBe('orders.cancel');
    expect(permissionFor('packed', 'shipped')).toBe('orders.edit');
  });

  it('say what happens to the money', () => {
    expect(moneyAfter('delivered')).toBe('collected');
    expect(moneyAfter('returned')).toBe('nothing_due');
    expect(moneyAfter('cancelled')).toBe('nothing_due');
    expect(moneyAfter('shipped')).toBeUndefined();
  });
});
