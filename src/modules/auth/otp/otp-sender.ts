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
import { SmsSender } from '../../../integrations/sms/sms-sender.js';

/** Delivers a one-time code to an email or phone. Throws an HttpException when it can't. */
export abstract class OtpSender {
  abstract send(to: Identifier, code: string): Promise<void>;
}

export const otpSmsMessage = (code: string, ttlSeconds: number) =>
  `Your Etaan verification code is ${code}. It expires in ${Math.ceil(ttlSeconds / 60)} minutes. Do not share it with anyone.`;

/** Phones: SMS through `SmsSender` (Alpha SMS). Emails: logged in development until an email provider is added. */
@Injectable()
export class DefaultOtpSender extends OtpSender {
  private readonly logger = new Logger('OTP');

  constructor(
    private readonly sms: SmsSender,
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

    // No email provider yet. Codes in production logs would let anyone with log access sign in as anyone.
    if (this.config.get('NODE_ENV', { infer: true }) === 'production') {
      throw new ServiceUnavailableException(
        'Sign-in by email is not available yet. Use your mobile number.',
      );
    }
    this.logger.log(`Sign-in code for ${to.value}: ${code}`);
  }
}
