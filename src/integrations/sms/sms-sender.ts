/** Sends a text message. Inject this, not a concrete gateway, so the gateway can change. */
export abstract class SmsSender {
  /** @param to E.164 phone number, e.g. +8801712345678 */
  abstract send(to: string, message: string): Promise<void>;
}

/** The gateway refused or couldn't be reached. */
export class SmsDeliveryError extends Error {
  constructor(
    message: string,
    readonly code?: string | number,
  ) {
    super(message);
    this.name = 'SmsDeliveryError';
  }
}
