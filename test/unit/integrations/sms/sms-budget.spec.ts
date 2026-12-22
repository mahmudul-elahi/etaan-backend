import type { ConfigService } from '@nestjs/config';
import type { Env } from '@src/core/config/env.validation.js';
import type { RedisService } from '@src/core/redis/redis.service.js';
import type { MailService } from '@src/integrations/mail/mail.service.js';
import { SmsBudget } from '@src/integrations/sms/sms-budget.js';
import {
  SmsBudgetError,
  SmsDeliveryError,
} from '@src/integrations/sms/sms-sender.js';

const TO = '+8801712345678';

const setUp = (perDay: number) => {
  const counts = new Map<string, number>();
  const add = (key: string, by: number) => {
    counts.set(key, (counts.get(key) ?? 0) + by);
    return counts.get(key)!;
  };
  const redis = {
    increment: async (key: string) => add(key, 1),
    decrement: async (key: string) => add(key, -1),
    setIfAbsent: async (key: string) => !counts.has(key) && add(key, 1) === 1,
  } as unknown as RedisService;
  const gateway = { send: vi.fn(async () => undefined) };
  const mail = { send: vi.fn(async () => undefined) };
  const settings: Partial<Env> = {
    SMS_PER_DAY: perDay,
    SHOP_EMAILS: ['shop@etaan.test'],
  };
  const budget = new SmsBudget(
    gateway,
    redis,
    mail as unknown as MailService,
    { get: (key: keyof Env) => settings[key] } as unknown as ConfigService<
      Env,
      true
    >,
  );
  return { budget, gateway, mail };
};

describe('SmsBudget', () => {
  it('sends no more than the budget, and warns the shop once', async () => {
    const { budget, gateway, mail } = setUp(5);
    for (let i = 0; i < 5; i++) await budget.send(TO, 'hi');
    await expect(budget.send(TO, 'hi')).rejects.toBeInstanceOf(SmsBudgetError);
    expect(gateway.send).toHaveBeenCalledTimes(5);
    expect(mail.send).toHaveBeenCalledTimes(1);
  });

  it('gives back what was certainly not sent, and only that', async () => {
    const { budget, gateway } = setUp(2);
    const fail = (failure: 'temporary' | 'unknown') =>
      gateway.send.mockRejectedValueOnce(
        new SmsDeliveryError('no', undefined, failure),
      );
    fail('temporary');
    await expect(budget.send(TO, 'hi')).rejects.toThrow('no');
    fail('unknown');
    await expect(budget.send(TO, 'hi')).rejects.toThrow('no');
    await budget.send(TO, 'hi');
    await expect(budget.send(TO, 'hi')).rejects.toBeInstanceOf(SmsBudgetError);
  });
});
