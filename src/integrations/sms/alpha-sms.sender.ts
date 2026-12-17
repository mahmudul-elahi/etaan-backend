import { Injectable, Logger } from '@nestjs/common';
import { SmsDeliveryError, SmsSender } from './sms-sender.js';

export interface AlphaSmsOptions {
  apiKey: string;
  /** Approved sender ID (masking). Leave out to send from Alpha's default number. */
  senderId?: string;
  baseUrl?: string;
  timeoutMs?: number;
}

/** Alpha's documented error codes (https://sms.net.bd/api). */
const ERRORS: Record<string, string> = {
  '400': 'Missing or invalid parameter',
  '403': 'No permission',
  '405': 'Authorization required (check ALPHA_SMS_API_KEY)',
  '409': 'Unknown server error',
  '410': 'Account expired',
  '411': 'Reseller account expired or suspended',
  '413': 'Invalid sender ID',
  '414': 'Message is empty',
  '415': 'Message is too long',
  '416': 'No valid number found',
  '417': 'Insufficient balance',
  '420': 'Content blocked',
};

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
      throw new SmsDeliveryError(
        `Alpha SMS unreachable: ${(error as Error).message}`,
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
      const reason =
        ERRORS[String(code)] ?? result?.msg ?? `HTTP ${response.status}`;
      throw new SmsDeliveryError(`Alpha SMS error ${code}: ${reason}`, code);
    }
    this.logger.log('SMS submitted', { requestId: result.data?.request_id });
  }
}
