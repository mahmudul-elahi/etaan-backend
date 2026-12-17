import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '@src/core/config/env.validation.js';
import {
  SmsDeliveryError,
  SmsSender,
} from '@src/integrations/sms/sms-sender.js';
import { DefaultOtpSender } from '@src/modules/auth/otp/otp-sender.js';

describe('DefaultOtpSender', () => {
  const sms = { send: vi.fn() } satisfies SmsSender;
  const configFor = (NODE_ENV: Env['NODE_ENV']) =>
    ({
      get: (key: string) => ({ NODE_ENV, OTP_TTL_SECONDS: 300 })[key],
    }) as unknown as ConfigService<Env, true>;
  const sender = new DefaultOtpSender(sms, configFor('development'));

  afterEach(() => sms.send.mockReset());

  it('texts the code to Bangladeshi numbers', async () => {
    await sender.send({ type: 'phone', value: '+8801712345678' }, '123456');
    expect(sms.send).toHaveBeenCalledWith(
      '+8801712345678',
      expect.stringContaining('123456'),
    );
  });

  it('refuses numbers outside Bangladesh without calling the gateway', async () => {
    await expect(
      sender.send({ type: 'phone', value: '+447911123456' }, '123456'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(sms.send).not.toHaveBeenCalled();
  });

  it('answers 503 when the gateway fails', async () => {
    sms.send.mockRejectedValueOnce(
      new SmsDeliveryError('Alpha SMS error 417: Insufficient balance', 417),
    );
    await expect(
      sender.send({ type: 'phone', value: '+8801712345678' }, '123456'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('refuses email codes in production (no email provider yet)', async () => {
    const prod = new DefaultOtpSender(sms, configFor('production'));
    await expect(
      prod.send({ type: 'email', value: 'a@b.com' }, '123456'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
