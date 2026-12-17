import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer, { type Transporter } from 'nodemailer';
import type { Env } from '../../core/config/env.validation.js';
import type { RenderedMail } from './mail.constants.js';

/** Where mail goes: an SMTP server, the log (outside production), or nowhere. */
export type MailRoute = 'smtp' | 'console' | 'none';

/**
 * Delivers an email over SMTP (SMTP_* settings). Without SMTP_HOST, outside production, prints
 * it to the log instead. Called by the mail queue's worker; request handlers use MailService.
 */
@Injectable()
export class MailTransportService implements OnModuleDestroy {
  private readonly logger = new Logger('Mail');
  private readonly transporter?: Transporter;
  private readonly from: string;
  readonly route: MailRoute;

  constructor(config: ConfigService<Env, true>) {
    this.from = config.get('SMTP_FROM', { infer: true });
    const host = config.get('SMTP_HOST', { infer: true });
    if (host) {
      const user = config.get('SMTP_USER', { infer: true });
      this.transporter = nodemailer.createTransport({
        host,
        port: config.get('SMTP_PORT', { infer: true }),
        secure: config.get('SMTP_SECURE', { infer: true }),
        ...(user && {
          auth: { user, pass: config.get('SMTP_PASS', { infer: true }) ?? '' },
        }),
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 20_000,
      });
      this.route = 'smtp';
    } else {
      this.route =
        config.get('NODE_ENV', { infer: true }) === 'production'
          ? 'none'
          : 'console';
    }
  }

  onModuleDestroy() {
    this.transporter?.close();
  }

  /** Throws when delivery fails, so the queue retries the job. */
  async send(to: string, mail: RenderedMail): Promise<void> {
    if (!this.transporter) {
      if (this.route === 'none') {
        throw new Error('Email is not set up: set SMTP_HOST');
      }
      this.logger.log(
        `(not sent, no SMTP_HOST) To: ${to} | Subject: ${mail.subject}\n${mail.text}`,
      );
      return;
    }
    await this.transporter.sendMail({
      from: this.from,
      to,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
    });
    this.logger.log(`Sent "${mail.subject}" to ${to}`);
  }
}
