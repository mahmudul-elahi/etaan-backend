import type { Job } from 'bullmq';
import type { PrismaService } from '@src/core/database/prisma.service.js';
import type { MailService } from '@src/integrations/mail/mail.service.js';
import {
  SmsDeliveryError,
  type SmsFailure,
} from '@src/integrations/sms/sms-sender.js';
import { OrderMessagesProcessor } from '@src/modules/orders/order-messages.processor.js';
import type { SendMessageJob } from '@src/modules/orders/order-messages.service.js';

const setUp = (channel: 'sms' | 'email') => {
  const row = { id: 'm1', orderId: 'ord_1', channel, status: 'pending' };
  const prisma = {
    orderMessage: {
      updateManyAndReturn: async () => {
        if (row.status !== 'pending') return [];
        row.status = 'sending';
        return [{ ...row }];
      },
      update: async ({ data }: { data: object }) => Object.assign(row, data),
    },
  } as unknown as PrismaService;
  const sms = { send: vi.fn(async () => undefined) };
  const mail = { send: vi.fn(async () => undefined) };
  const processor = new OrderMessagesProcessor(
    prisma,
    sms,
    mail as unknown as MailService,
  );
  const run = (attemptsMade = 0) =>
    processor.process({
      data: { messageId: 'm1' },
      attemptsMade,
      opts: { attempts: 8 },
    } as Job<SendMessageJob>);
  const failSms = (failure: SmsFailure) =>
    sms.send.mockRejectedValueOnce(
      new SmsDeliveryError(failure, undefined, failure),
    );
  return { row, sms, mail, run, failSms };
};

describe('OrderMessagesProcessor', () => {
  it('sends a message once, however often the job runs', async () => {
    const { row, sms, run } = setUp('sms');
    await run();
    await run();
    expect(row.status).toBe('sent');
    expect(sms.send).toHaveBeenCalledTimes(1);
  });

  it('tries again when the SMS was certainly not sent', async () => {
    const { row, sms, run, failSms } = setUp('sms');
    failSms('temporary');
    await expect(run()).rejects.toThrow('temporary');
    expect(row.status).toBe('pending');
    await run(1);
    expect(row.status).toBe('sent');
    expect(sms.send).toHaveBeenCalledTimes(2);
  });

  it.each(['unknown', 'permanent'] as const)(
    'gives up on an SMS when the failure is %s',
    async (failure) => {
      const { row, sms, run, failSms } = setUp('sms');
      failSms(failure);
      await run();
      await run();
      expect(row.status).toBe('failed');
      expect(sms.send).toHaveBeenCalledTimes(1);
    },
  );

  it('gives up after the last try', async () => {
    const { row, run, failSms } = setUp('sms');
    failSms('temporary');
    await run(7);
    expect(row.status).toBe('failed');
  });

  it("hands email over under the message's id", async () => {
    const { mail, run } = setUp('email');
    await run();
    expect(mail.send.mock.calls[0]).toContainEqual({ id: 'm1' });
  });
});
