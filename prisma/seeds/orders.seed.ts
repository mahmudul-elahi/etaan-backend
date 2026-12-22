import type { PrismaClient } from '../../src/generated/prisma/client.js';
import type { DeliveryStatus } from '../../src/generated/prisma/enums.js';
import { settingSchemas } from '../../src/modules/content/content.schemas.js';
import { deliveryFee, deliveryTo } from '../../src/modules/orders/delivery.js';
import { moneyAfter } from '../../src/modules/orders/order-moves.js';
import { COLOURS } from './data/options.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const COUNT = 30;

/** Made up, as in the storefront's mock; the numbers follow the demo customer's. */
const PEOPLE = [
  ['Arif Hossain', 'dhaka', 'dhaka', 'Dhanmondi'],
  ['Nusrat Jahan', 'dhaka', 'dhaka', 'Uttara'],
  ['Mahmud Karim', 'dhaka', 'gazipur', 'Tongi'],
  ['Sharmin Akhter', 'chattogram', 'chattogram', 'Agrabad'],
  ['Rezaul Alam', 'sylhet', 'sylhet', 'Zindabazar'],
  ['Tania Sultana', 'khulna', 'khulna', 'Sonadanga'],
] as const;

/** How far an order got, by its age: the newest wait for staff, the oldest are done. */
const ROUTES: { days: number; routes: DeliveryStatus[][] }[] = [
  { days: 1, routes: [['placed']] },
  {
    days: 3,
    routes: [
      ['placed', 'confirmed'],
      ['placed', 'confirmed', 'packed'],
      ['placed', 'cancelled'],
    ],
  },
  {
    days: 6,
    routes: [
      ['placed', 'confirmed', 'packed', 'shipped'],
      ['placed', 'confirmed', 'packed', 'shipped', 'delivery_failed'],
    ],
  },
  {
    days: Infinity,
    routes: [
      ['placed', 'confirmed', 'packed', 'shipped', 'delivered'],
      ['placed', 'confirmed', 'packed', 'shipped', 'delivered'],
      ['placed', 'confirmed', 'packed', 'shipped', 'delivered'],
      [
        'placed',
        'confirmed',
        'packed',
        'shipped',
        'delivery_failed',
        'returned',
      ],
    ],
  },
];

/**
 * Orders of the last month for the console's lists and dashboard. Only for a shop without orders.
 * No messages are sent for them, and the demo stock is what is left after them.
 */
export async function seedDemoOrders(prisma: PrismaClient): Promise<void> {
  if ((await prisma.order.count()) > 0) return;
  const setting = await prisma.siteSetting.findUniqueOrThrow({
    where: { key: 'delivery' },
  });
  const delivery = settingSchemas.delivery.parse(setting.value);
  const products = await prisma.product.findMany({
    where: { status: 'active' },
    include: { photos: { orderBy: { position: 'asc' } } },
    orderBy: { salesRank: 'asc' },
    take: 25,
  });
  if (products.length === 0) return;

  await prisma.$transaction(
    async (tx) => {
      for (let n = 0; n < COUNT; n++) {
        const [name, divisionCode, districtCode, area] =
          PEOPLE[n % PEOPLE.length]!;
        const lines = Array.from({ length: 1 + (n % 3) }, (_, position) => {
          const product = products[(n * 7 + position * 3) % products.length]!;
          const colour = product.colours[n % product.colours.length]!;
          const photo = product.photos.find((entry) => entry.colour === colour);
          return {
            position,
            productId: product.id,
            slug: product.slug,
            name: product.name,
            colour,
            colourName:
              COLOURS.find((entry) => entry.code === colour)?.name ?? colour,
            size: product.sizes[(n + position) % product.sizes.length]!,
            qty: n % 5 === 0 ? 2 : 1,
            unitPrice: product.price,
            mediaId: photo?.mediaId,
            src: photo?.src,
            alt: photo?.alt ?? product.name,
            width: photo?.width ?? 1200,
            height: photo?.height ?? 1500,
          };
        });
        const subtotal = lines.reduce(
          (sum, line) => sum + line.unitPrice * line.qty,
          0,
        );
        const fee = deliveryFee(delivery, districtCode, subtotal);
        const zone = deliveryTo(delivery, districtCode);

        // About one a day, at different hours, the newest an hour ago.
        const age = n * DAY * 0.9 + ((n * 5) % 7) * HOUR + HOUR;
        const { routes } = ROUTES.find(({ days }) => age < days * DAY)!;
        const route = routes[n % routes.length]!;
        const status = route.at(-1)!;
        const placedAt = Date.now() - age;
        const shipped = route.includes('shipped');
        const id = `ord_demo_${String(n + 1).padStart(2, '0')}`;
        await tx.order.create({
          data: {
            id,
            number: `ET-9000${String(n + 1).padStart(4, '0')}`,
            status,
            // The courier has paid for the older ones.
            money:
              status === 'delivered' && n % 2 === 0
                ? 'settled'
                : (moneyAfter(status) ?? 'due'),
            paymentMethod: 'cod',
            placedAt: new Date(placedAt),
            name,
            phone: `+88017110000${10 + (n % PEOPLE.length)}`,
            divisionCode,
            districtCode,
            area,
            street: `House ${n + 1}, Road ${1 + (n % 12)}`,
            note: n % 4 === 0 ? 'Please call before you come.' : '',
            zone: zone.id,
            zoneName: zone.name,
            etaMin: zone.etaDays.min,
            etaMax: zone.etaDays.max,
            subtotal,
            deliveryFee: fee,
            total: subtotal + fee,
            ...(shipped && {
              courier: 'pathao' as const,
              trackingNumber: `DEMO${1000 + n}`,
            }),
            ...(status === 'cancelled' && {
              cancelReason: 'The customer changed their mind.',
            }),
            version: route.length,
            lines: { createMany: { data: lines } },
            events: {
              createMany: {
                data: route.map((step, index) => ({
                  status: step,
                  // Spread over the time since, and never in the future.
                  at: new Date(
                    placedAt +
                      Math.min(index * 20 * HOUR, (age * index) / route.length),
                  ),
                })),
              },
            },
          },
        });
      }
    },
    { timeout: 60_000 },
  );
  console.log(`orders    ${COUNT} demo orders added`);
}
