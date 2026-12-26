import type {
  Prisma,
  PrismaClient,
} from '../../src/generated/prisma/client.js';
import type { DeliveryStatus } from '../../src/generated/prisma/enums.js';
import { newId } from '../../src/core/store-api/new-id.js';
import {
  addDays,
  DAY,
  dhakaDay,
  startOfDhakaDay,
} from '../../src/core/time/dhaka-day.js';
import { settingSchemas } from '../../src/modules/content/content.schemas.js';
import { deliveryFee, deliveryTo } from '../../src/modules/orders/delivery.js';
import { moneyOf } from '../../src/modules/orders/order-money.js';
import {
  colourName,
  type DemoProduct,
  readDemoProducts,
  toPhotos,
} from './data/demo-products.js';

/** "Last 30 days" and the 30 days before it. */
const DAYS = 60;
const SETTLED_AFTER_DAYS = 12;
const COURIERS = ['pathao', 'steadfast', 'redx', 'paperfly'];

/** Made up, as in the storefront's mock. */
const CUSTOMERS = [
  ['Arif Hossain', 'dhaka', 'dhaka', 'Dhanmondi', 'House 12, Road 5'],
  ['Nusrat Jahan', 'dhaka', 'dhaka', 'Uttara', 'House 8, Road 14, Sector 7'],
  ['Mahmud Karim', 'dhaka', 'gazipur', 'Tongi', 'College Road 21'],
  ['Sharmin Akhter', 'chattogram', 'chattogram', 'Agrabad', 'Access Road 40'],
  ['Rezaul Alam', 'sylhet', 'sylhet', 'Zindabazar', 'Bondor Road 3'],
  ['Tania Sultana', 'khulna', 'khulna', 'Sonadanga', 'Main Road 17'],
] as const;

type Delivery = ReturnType<typeof settingSchemas.delivery.parse>;

/** FNV-1a: always the same number for the same text. */
const hash = (text: string) => {
  let value = 0x811c9dc5;
  for (let index = 0; index < text.length; index++)
    value = Math.imul(value ^ text.charCodeAt(index), 0x01000193);
  return value >>> 0;
};

const pick = <T>(list: readonly T[], roll: number) => list[roll % list.length]!;

const dhakaTime = (day: string, minutes: number) =>
  new Date(startOfDhakaDay(day).getTime() + minutes * 60_000);

/** One to three items at their normal price. */
function linesOf(orderId: string, products: DemoProduct[]) {
  const lines = new Map<
    string,
    Omit<Prisma.OrderLineCreateManyInput, 'position'>
  >();
  const count = 1 + (hash(`${orderId}|lines`) % 3);
  for (let index = 0; index < count; index++) {
    const roll = hash(`${orderId}|line|${index}`);
    const product = pick(products, roll);
    const colour = pick(product.colours, roll);
    const size = pick(product.sizes, roll);
    const { mediaId, src, alt, width, height } = toPhotos(product).find(
      (photo) => photo.colour === colour,
    )!;
    lines.set(`${product.id}-${colour}-${size}`, {
      orderId,
      productId: product.id,
      slug: product.slug,
      name: product.name,
      colour,
      colourName: colourName(colour),
      size,
      qty: roll % 5 === 0 ? 2 : 1,
      unitPrice: product.price,
      mediaId,
      src,
      alt,
      width,
      height,
    });
  }
  return [...lines.values()].map((line, position) => ({ ...line, position }));
}

/** [step, days after the order, minutes after midnight]. About 4% are cancelled, 6% come back. */
function planOf(id: string): [DeliveryStatus, number, number][] {
  const roll = hash(`${id}|outcome`) % 100;
  if (roll < 4) return [['cancelled', 0, 1360]];
  return [
    ['confirmed', 0, 1330 + (hash(id) % 60)],
    ['packed', 1, 660],
    ['shipped', 2, 720],
    ...(roll < 10
      ? ([
          ['delivery_failed', 4, 960],
          ['returned', 7, 780],
        ] as [DeliveryStatus, number, number][])
      : ([['delivered', 4, 840]] as [DeliveryStatus, number, number][])),
  ];
}

function demoOrder(
  day: string,
  age: number,
  index: number,
  products: DemoProduct[],
  delivery: Delivery,
) {
  const id = `demo-${day.replaceAll('-', '')}-${index}`;
  const [name, divisionCode, districtCode, area, street] = pick(
    CUSTOMERS,
    hash(id),
  );
  const placedAt = dhakaTime(day, 420 + (hash(`${id}|time`) % 870));
  // A step shows from the day after it happened, so today's orders wait for staff.
  const steps = planOf(id).filter(([, after]) => age > after);
  const events: Prisma.OrderEventCreateManyInput[] = [
    { orderId: id, status: 'placed', at: placedAt },
    ...steps.map(([status, after, minutes]) => ({
      orderId: id,
      status,
      at: dhakaTime(addDays(day, after), minutes),
    })),
  ];
  const { status } = events.at(-1)!;
  const lines = linesOf(id, products);
  const subtotal = lines.reduce(
    (sum, line) => sum + line.unitPrice * line.qty,
    0,
  );
  const fee = deliveryFee(delivery, districtCode, subtotal);
  const zone = deliveryTo(delivery, districtCode);
  // Multiplying by a number without a common factor gives every order its own 8 digits.
  const digits =
    (((Date.parse(day) / DAY) * 100 + index) * 7_654_321) % 100_000_000;

  const total = subtotal + fee;
  const paid = status === 'delivered' && age >= SETTLED_AFTER_DAYS ? total : 0;
  const timeOf = (step: DeliveryStatus) =>
    events.find((event) => event.status === step)?.at;

  const order = {
    id,
    number: `ET-${String(digits).padStart(8, '0')}`,
    status,
    money: moneyOf(status, { total, paid }),
    paid,
    shippedAt: timeOf('shipped'),
    deliveredAt: timeOf('delivered'),
    paymentMethod: 'cod',
    placedAt,
    name,
    phone: `+88013000000${String(hash(id) % 90).padStart(2, '0')}`,
    divisionCode,
    districtCode,
    area,
    street,
    note: '',
    zone: zone.id,
    zoneName: zone.name,
    etaMin: zone.etaDays.min,
    etaMax: zone.etaDays.max,
    subtotal,
    deliveryFee: fee,
    total,
    ...(events.some((event) => event.status === 'shipped') && {
      courier: pick(COURIERS, hash(id)),
      trackingNumber: String(10_000_000 + (hash(`${id}|parcel`) % 90_000_000)),
    }),
    ...(status === 'cancelled' && { cancelReason: 'Customer cancelled.' }),
    version: events.length,
  } satisfies Prisma.OrderCreateManyInput;
  return { order, lines, events };
}

/** The mock's orders up to now, newest day first: 20 to 60 a day, the same ones for the same day. */
export function demoOrders(
  now: Date,
  products: DemoProduct[],
  delivery: Delivery,
) {
  const today = dhakaDay(now);
  return Array.from({ length: DAYS }, (_, age) => {
    const day = addDays(today, -age);
    const count = 20 + (hash(`orders|${day}`) % 41);
    return Array.from({ length: count }, (_, index) =>
      demoOrder(day, age, index, products, delivery),
    );
  })
    .flat()
    .filter(({ order }) => order.placedAt <= now);
}

/** A customer for each number that ordered, by the name of the newest order. */
async function addCustomers(tx: Prisma.TransactionClient): Promise<void> {
  const newest = await tx.order.findMany({
    where: { customerId: null, id: { startsWith: 'demo-' } },
    distinct: ['phone'],
    orderBy: [{ phone: 'asc' }, { placedAt: 'desc' }],
  });
  for (const { phone, name, email } of newest) {
    const known = await tx.customerPhone.findUnique({ where: { phone } });
    const customerId = known?.customerId ?? newId('cus');
    if (!known)
      await tx.customer.create({
        data: {
          id: customerId,
          name,
          phone,
          email,
          phones: { create: { phone } },
        },
      });
    await tx.order.updateMany({
      where: { phone, customerId: null },
      data: { customerId },
    });
  }
}

/**
 * Two months of orders for the console's lists and dashboard. Running it again adds the days since;
 * orders that are there stay as they are. No messages are sent for them, and the demo stock is what
 * is left after them.
 */
export async function seedDemoOrders(prisma: PrismaClient): Promise<void> {
  const setting = await prisma.siteSetting.findUniqueOrThrow({
    where: { key: 'delivery' },
  });
  const all = demoOrders(
    new Date(),
    await readDemoProducts(),
    settingSchemas.delivery.parse(setting.value),
  );

  const count = await prisma.$transaction(
    async (tx) => {
      const taken = await tx.order.findMany({
        where: {
          OR: [
            { id: { in: all.map(({ order }) => order.id) } },
            { number: { in: all.map(({ order }) => order.number) } },
          ],
        },
        select: { id: true, number: true },
      });
      const known = new Set(taken.flatMap(({ id, number }) => [id, number]));
      const added = all.filter(
        ({ order }) => !known.has(order.id) && !known.has(order.number),
      );
      await tx.order.createMany({ data: added.map(({ order }) => order) });
      await tx.orderLine.createMany({ data: added.flatMap((o) => o.lines) });
      await tx.orderEvent.createMany({ data: added.flatMap((o) => o.events) });
      await tx.payment.createMany({
        data: added.flatMap(({ order }) =>
          order.paid > 0
            ? [
                {
                  id: `pay_${order.id}`,
                  at: order.deliveredAt,
                  orderId: order.id,
                  direction: 'in' as const,
                  method: 'courier' as const,
                  amount: order.paid,
                  by: 'Demo',
                },
              ]
            : [],
        ),
      });
      await addCustomers(tx);
      return added.length;
    },
    { timeout: 60_000 },
  );
  console.log(`orders    ${count} demo orders added`);
}
