/** Sends a text message. Inject this, not a concrete gateway, so the gateway can change. */
export abstract class SmsSender {
  /** @param to E.164 phone number, e.g. +8801712345678 */
  abstract send(to: string, message: string): Promise<void>;
}

/**
 * What a failure says about the message:
 * - `temporary`: certainly not sent, and worth trying again later;
 * - `permanent`: certainly not sent, and it never will be (a bad number or text);
 * - `unknown`: no clear answer. It may have arrived, so sending it again could send it twice.
 */
export type SmsFailure = 'temporary' | 'permanent' | 'unknown';

/** The gateway refused or couldn't be reached. */
export class SmsDeliveryError extends Error {
  constructor(
    message: string,
    readonly code?: string | number,
    readonly failure: SmsFailure = 'unknown',
  ) {
    super(message);
    this.name = 'SmsDeliveryError';
  }
}

/** Today's messages are used up (SMS_PER_DAY). Nothing was sent. */
export class SmsBudgetError extends SmsDeliveryError {
  constructor() {
    super('The daily SMS budget is used up', undefined, 'permanent');
    this.name = 'SmsBudgetError';
  }
}
