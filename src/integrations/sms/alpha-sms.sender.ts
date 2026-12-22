import { Injectable, Logger } from '@nestjs/common';
import { SmsDeliveryError, SmsSender, type SmsFailure } from './sms-sender.js';

export interface AlphaSmsOptions {
  apiKey: string;
  /** Approved sender ID (masking). Leave out to send from Alpha's default number. */
  senderId?: string;
  baseUrl?: string;
  timeoutMs?: number;
}

/** Alpha's documented error codes (https://sms.net.bd/api), and what each says about the message. */
const ERRORS: Record<string, [reason: string, failure: SmsFailure]> = {
  '400': ['Missing or invalid parameter', 'permanent'],
  // The account: someone can put it right, and then the same message goes through.
  '403': ['No permission', 'temporary'],
  '405': ['Authorization required (check ALPHA_SMS_API_KEY)', 'temporary'],
  '409': ['Unknown server error', 'unknown'],
  '410': ['Account expired', 'temporary'],
  '411': ['Reseller account expired or suspended', 'temporary'],
  '413': ['Invalid sender ID', 'temporary'],
  '414': ['Message is empty', 'permanent'],
  '415': ['Message is too long', 'permanent'],
  '416': ['No valid number found', 'permanent'],
  '417': ['Insufficient balance', 'temporary'],
  '420': ['Content blocked', 'permanent'],
};

/** Failures from before the request left this server; after any other it may have been read. */
const NEVER_CONNECTED = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
]);

/** Alpha Net Bangladesh (sms.net.bd) gateway. Delivers to Bangladeshi numbers only. */
@Injectable()
export class AlphaSmsSender extends SmsSender {
  private readonly logger = new Logger(AlphaSmsSender.name);
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(private readonly options: AlphaSmsOptions) {
    super();
    this.baseUrl = (options.baseUrl ?? 'https://api.sms.net.bd').replace(
      /\/$/,
      '',
    );
    this.timeoutMs = options.timeoutMs ?? 10_000;
  }

  async send(to: string, message: string): Promise<void> {
    const body = new URLSearchParams({
      api_key: this.options.apiKey,
      msg: message,
      to: to.replace(/^\+/, ''), // Alpha wants 8801XXXXXXXXX
    });
    if (this.options.senderId) body.set('sender_id', this.options.senderId);

    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/sendsms`, {
        method: 'POST',
        body, // application/x-www-form-urlencoded
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      const { message, cause } = error as Error;
      const code = (cause as { code?: string } | undefined)?.code;
      throw new SmsDeliveryError(
        `Alpha SMS unreachable: ${message}`,
        code,
        code && NEVER_CONNECTED.has(code) ? 'temporary' : 'unknown',
      );
    }

    const result = (await response.json().catch(() => null)) as {
      error?: number | string;
      msg?: string;
      data?: { request_id?: number | string };
    } | null;

    // The docs show `error` as a number; some of their samples compare it as a string.
    if (!result || String(result.error) !== '0') {
      const code = result?.error ?? response.status;
      // Only Alpha's own answer counts: a proxy's 400 or 403 page says nothing about the message.
      const [reason, failure] = (result && ERRORS[String(code)]) || [
        result?.msg ?? `HTTP ${response.status}`,
        'unknown' as const,
      ];
      throw new SmsDeliveryError(
        `Alpha SMS error ${code}: ${reason}`,
        code,
        failure,
      );
    }
    this.logger.log('SMS submitted', { requestId: result.data?.request_id });
  }
}
