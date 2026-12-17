import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  DEFAULT_COUNTRY_CODE,
  type Identifier,
} from '../../../core/identifier/identifier.js';
import type { Env } from '../../../core/config/env.validation.js';
import { escapeHtml } from '../../../integrations/mail/escape-html.js';
import type { RenderedMail } from '../../../integrations/mail/mail.constants.js';
import { MailService } from '../../../integrations/mail/mail.service.js';
import { SmsSender } from '../../../integrations/sms/sms-sender.js';

/** Delivers a one-time code to an email or phone. Throws an HttpException when it can't. */
export abstract class OtpSender {
  abstract send(to: Identifier, code: string): Promise<void>;
}

export const otpSmsMessage = (code: string, ttlSeconds: number) =>
  `Your Etaan verification code is ${code}. It expires in ${Math.ceil(ttlSeconds / 60)} minutes. Do not share it with anyone.`;

export const otpEmail = (code: string, ttlSeconds: number): RenderedMail => {
  const minutes = Math.ceil(ttlSeconds / 60);
  return {
    subject: `${code} is your Etaan sign-in code`,
    text: `Your Etaan sign-in code is ${code}. It expires in ${minutes} minutes. Do not share it with anyone. If you didn't ask for it, ignore this email.`,
    html: `<p>Your Etaan sign-in code is</p><p style="font-size:28px;font-weight:bold;letter-spacing:4px">${escapeHtml(code)}</p><p>It expires in ${minutes} minutes. Do not share it with anyone.</p><p style="color:#666">If you didn't ask for it, ignore this email.</p>`,
  };
};

/** Phones: SMS through `SmsSender` (Alpha SMS). Emails: queued through `MailService` (SMTP). */
@Injectable()
export class DefaultOtpSender extends OtpSender {
  private readonly logger = new Logger('OTP');

  constructor(
    private readonly sms: SmsSender,
    private readonly mail: MailService,
    private readonly config: ConfigService<Env, true>,
  ) {
    super();
  }

  async send(to: Identifier, code: string): Promise<void> {
    if (to.type === 'phone') {
      // Alpha SMS only delivers inside Bangladesh.
      if (!to.value.startsWith(`+${DEFAULT_COUNTRY_CODE}`)) {
        throw new BadRequestException(
          'Only Bangladeshi mobile numbers are supported',
        );
      }
      try {
        await this.sms.send(
          to.value,
          otpSmsMessage(
            code,
            this.config.get('OTP_TTL_SECONDS', { infer: true }),
          ),
        );
      } catch (error) {
        this.logger.error('Sending the OTP SMS failed', {
          error: (error as Error).message,
        });
        throw new ServiceUnavailableException(
          'Could not send the code. Please try again.',
        );
      }
      return;
    }

    // No SMTP in production: refuse rather than queue a code that never arrives.
    if (!this.mail.isConfigured()) {
      throw new ServiceUnavailableException(
        'Sign-in by email is not available yet. Use your mobile number.',
      );
    }
    await this.mail.send(
      to.value,
      otpEmail(code, this.config.get('OTP_TTL_SECONDS', { infer: true })),
      { sensitive: true },
    );
  }
}
