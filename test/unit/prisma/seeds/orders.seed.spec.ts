import { demoOrders } from '../../../../prisma/seeds/orders.seed.js';
import { readDemoProducts } from '../../../../prisma/seeds/data/demo-products.js';
import { SETTINGS } from '../../../../prisma/seeds/data/settings.js';
import { settingSchemas } from '@src/modules/content/content.schemas.js';

describe('demo orders', async () => {
  const products = await readDemoProducts();
  const delivery = settingSchemas.delivery.parse(SETTINGS.delivery);
  const at = (now: string) => demoOrders(new Date(now), products, delivery);
  const orders = at('2026-12-22T09:00:00Z');

  it('are the ones of the storefront mock', () => {
    // Counted and copied from the mock itself, at the same moment.
    expect(orders).toHaveLength(2392);
    const found = orders.find(({ order }) => order.id === 'demo-20261220-30')!;
    expect(found.order).toMatchObject({
      number: 'ET-75334330',
      status: 'packed',
      money: 'due',
      phone: '+8801300000070',
      total: 567000,
      version: 3,
    });
    expect(
      found.lines.map((l) => [l.productId, l.colour, l.size, l.qty]),
    ).toEqual([
      ['prd_001', 'white', 'S', 2],
      ['prd_060', 'maroon', 'XL', 1],
    ]);
    expect(found.events.map((e) => (e.at as Date).toISOString())).toEqual([
      '2026-12-20T10:53:00.000Z',
      '2026-12-20T16:20:00.000Z',
      '2026-12-21T05:00:00.000Z',
    ]);
  });

  it('have their own numbers, also those of later days', () => {
    const all = [...orders, ...at('2027-02-20T09:00:00Z')];
    const ids = new Set(all.map(({ order }) => order.id));
    expect(new Set(all.map(({ order }) => order.number)).size).toBe(ids.size);
  });

  it('are never from the future', () => {
    const now = Date.parse('2026-12-22T09:00:00Z');
    const times = orders.flatMap(({ events }) =>
      events.map(({ at: moment }) => (moment as Date).getTime()),
    );
    expect(Math.max(...times)).toBeLessThanOrEqual(now);
  });
});
