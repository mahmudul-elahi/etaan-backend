import { ConfigService } from '@nestjs/config';
import { InMemoryMailTransport, MailModule } from '@nestjs/mail';
import { Test } from '@nestjs/testing';
import type { Job } from 'bullmq';
import { MAIL_SEND_JOB } from '@src/integrations/mail/mail.constants.js';
import { MailProcessor } from '@src/integrations/mail/mail.processor.js';
import { otpEmail } from '@src/modules/auth/otp/otp-sender.js';

describe('MailProcessor', () => {
  const mailbox = new InMemoryMailTransport();
  const settings = { NODE_ENV: 'development', SMTP_HOST: undefined };
  let processor: MailProcessor;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        MailModule.forRoot({
          transport: mailbox,
          from: 'Etaan <no-reply@etaan.test>',
          retry: false,
        }),
      ],
      providers: [
        MailProcessor,
        {
          provide: ConfigService,
          useValue: { get: (key: keyof typeof settings) => settings[key] },
        },
      ],
    }).compile();
    processor = moduleRef.get(MailProcessor);
  });

  afterEach(() => mailbox.clear());

  const job = (name = MAIL_SEND_JOB) =>
    ({
      name,
      data: { to: 'a@example.com', mail: otpEmail('123456', 300) },
    }) as Job;

  it('delivers a queued email through the mailer', async () => {
    await processor.process(job());
    mailbox.assertSent({ to: 'a@example.com' });
    expect(mailbox.mails[0]!.html).toContain('123456');
  });

  it('refuses unknown jobs and, in production, a missing SMTP_HOST', async () => {
    await expect(processor.process(job('other'))).rejects.toThrow();
    settings.NODE_ENV = 'production';
    await expect(processor.process(job())).rejects.toThrow(/SMTP_HOST/);
    settings.NODE_ENV = 'development';
    mailbox.assertNotSent();
  });
});
