import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service.js';

@Injectable()
export class NewsletterService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Keeps the address as `pending`. Anyone can type anyone's address, so nothing may be mailed to
   * it before its owner confirms; the storefront has no page for that yet.
   */
  async subscribe(email: string): Promise<void> {
    await this.prisma.newsletterSubscriber.createMany({
      data: { email },
      skipDuplicates: true,
    });
  }
}
