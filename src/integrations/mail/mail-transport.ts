import type { ConfigService } from '@nestjs/config';
import {
  LogMailTransport,
  type MailTransport,
  SmtpTransport,
} from '@nestjs/mail';
import type { Env } from '../../core/config/env.validation.js';

/** Where mail goes: an SMTP server, the log (outside production), or nowhere. */
export type MailRoute = 'smtp' | 'console' | 'none';

export const mailRoute = (config: ConfigService<Env, true>): MailRoute => {
  if (config.get('SMTP_HOST', { infer: true })) return 'smtp';
  return config.get('NODE_ENV', { infer: true }) === 'production'
    ? 'none'
    : 'console';
};

/** SMTP (SMTP_* settings), or the log when there is no SMTP_HOST. */
export function mailTransport(config: ConfigService<Env, true>): MailTransport {
  const host = config.get('SMTP_HOST', { infer: true });
  if (!host) return new LogMailTransport({ body: true });
  const user = config.get('SMTP_USER', { infer: true });
  return new SmtpTransport({
    host,
    port: config.get('SMTP_PORT', { infer: true }),
    secure: config.get('SMTP_SECURE', { infer: true }),
    ...(user && {
      auth: { user, pass: config.get('SMTP_PASS', { infer: true }) ?? '' },
    }),
    pool: true,
    timeouts: { connect: '10s', greeting: '10s', command: '20s' },
  });
}
