import type { ConfigService } from '@nestjs/config';
import type { Queue } from 'bullmq';
import type { Env } from '@src/core/config/env.validation.js';
import type { PrismaService } from '@src/core/database/prisma.service.js';
import type { Order, Prisma } from '@src/generated/prisma/client.js';
import {
  OrderMessagesService,
  type SendMessageJob,
} from '@src/modules/orders/order-messages.service.js';

const order = {
  id: 'ord_1',
  number: 'ET-12345678',
  phone: '+8801712345678',
  email: 'customer@example.com',
} as Order;

/** The channels an order's news goes out on. */
const channels = async (settings: Partial<Env>) => {
  const createMany = vi.fn();
  const service = new OrderMessagesService(
    {} as PrismaService,
    {} as Queue<SendMessageJob>,
    {
      get: (name: keyof Env) => settings[name],
    } as unknown as ConfigService<Env, true>,
  );
  await service.writeNews(
    { orderMessage: { createMany } } as unknown as Prisma.TransactionClient,
    'confirmed',
    order,
  );
  const [{ data }] = createMany.mock.calls[0] as [
    { data: { channel: string }[] },
  ];
  return data.map(({ channel }) => channel);
};

describe('News about an order', () => {
  it('goes by email only while the live shop has no SMS account', async () => {
    const live = { NODE_ENV: 'production' } as const;
    expect(await channels(live)).toEqual(['email']);
    expect(await channels({ ...live, ALPHA_SMS_API_KEY: 'key' })).toEqual([
      'sms',
      'email',
    ]);
    expect(await channels({ NODE_ENV: 'development' })).toEqual([
      'sms',
      'email',
    ]);
  });
});
