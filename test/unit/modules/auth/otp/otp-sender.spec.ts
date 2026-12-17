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
import type { MailService } from '@src/integrations/mail/mail.service.js';
import { DefaultOtpSender } from '@src/modules/auth/otp/otp-sender.js';

describe('DefaultOtpSender', () => {
  const sms = { send: vi.fn() } satisfies SmsSender;
  const configFor = (NODE_ENV: Env['NODE_ENV']) =>
    ({
      get: (key: string) => ({ NODE_ENV, OTP_TTL_SECONDS: 300 })[key],
    }) as unknown as ConfigService<Env, true>;
  const mailFor = (configured: boolean) => ({
    isConfigured: () => configured,
    send: vi.fn(),
  });
  const mail = mailFor(true);
  const sender = new DefaultOtpSender(
    sms,
    mail as unknown as MailService,
    configFor('development'),
  );

  afterEach(() => {
    sms.send.mockReset();
    mail.send.mockReset();
  });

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

  it('queues email codes as sensitive mail', async () => {
    await sender.send({ type: 'email', value: 'a@b.com' }, '123456');
    expect(mail.send).toHaveBeenCalledWith(
      'a@b.com',
      expect.objectContaining({ subject: expect.stringContaining('123456') }),
      { sensitive: true },
    );
  });

  it('refuses email codes when email is not set up', async () => {
    const noMail = mailFor(false);
    const prod = new DefaultOtpSender(
      sms,
      noMail as unknown as MailService,
      configFor('production'),
    );
    await expect(
      prod.send({ type: 'email', value: 'a@b.com' }, '123456'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(noMail.send).not.toHaveBeenCalled();
  });
});
