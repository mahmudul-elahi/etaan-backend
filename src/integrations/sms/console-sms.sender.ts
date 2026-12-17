import { Logger } from '@nestjs/common';
import { SmsSender } from './sms-sender.js';

/** Development only: prints messages to the log instead of sending them. */
export class ConsoleSmsSender extends SmsSender {
  private readonly logger = new Logger('SMS');

  async send(to: string, message: string): Promise<void> {
    this.logger.log(`To ${to}: ${message}`);
  }
}
