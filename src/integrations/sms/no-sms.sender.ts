import { SmsDeliveryError, SmsSender } from './sms-sender.js';

/** The shop has no SMS account yet: whoever asks for a code by SMS hears that none can be sent. */
export class NoSmsSender extends SmsSender {
  send(): Promise<void> {
    return Promise.reject(
      new SmsDeliveryError(
        'There is no SMS account (ALPHA_SMS_API_KEY)',
        undefined,
        'permanent',
      ),
    );
  }
}
