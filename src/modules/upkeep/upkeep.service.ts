import { Injectable, Logger } from '@nestjs/common';
import { InjectDisk, type StorageDisk } from '@nestjs/storage';
import { PrismaService } from '../../core/database/prisma.service.js';
import { DAY } from '../../core/time/dhaka-day.js';
import { ProductEditorService } from '../catalog-admin/product-editor.service.js';
import {
  UNFINISHED_KEPT,
  UnfinishedService,
} from '../checkout/unfinished.service.js';
import { ExpensesService } from '../expenses/expenses.service.js';
import { ItemsService } from '../items/items.service.js';
import { MEDIA_DISK, PENDING_PREFIX } from '../media/media-storage.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { OrderMessagesService } from '../orders/order-messages.service.js';
import { TasksService } from '../tasks/tasks.service.js';
import { VideosService } from '../videos/videos.service.js';

const MINUTE = 60_000;

const OPEN_CHECKOUTS_KEPT = DAY;
/** The order page is what people come back to; a retry of "place order" comes within minutes. */
const PLACED_CHECKOUTS_KEPT = 7 * DAY;
const UNCONFIRMED_KEPT = 7 * DAY;

const ago = (ms: number) => new Date(Date.now() - ms);

/** What has to happen without anyone asking for it. Every task can run twice, or late. */
@Injectable()
export class UpkeepService {
  private readonly logger = new Logger(UpkeepService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly messages: OrderMessagesService,
    private readonly products: ProductEditorService,
    private readonly unfinished: UnfinishedService,
    private readonly tasks: TasksService,
    private readonly expenses: ExpensesService,
    private readonly items: ItemsService,
    private readonly notifications: NotificationsService,
    @InjectDisk(MEDIA_DISK) private readonly disk: StorageDisk,
    private readonly videos: VideosService,
  ) {}

  /** Order messages the queue lost: Redis was down, or a server stopped in the middle. */
  async sendForgottenMessages(): Promise<void> {
    const stuck = {
      status: 'sending' as const,
      updatedAt: { lt: ago(10 * MINUTE) },
    };
    // An SMS may have gone out just before the server stopped. Better none than two.
    const { count } = await this.prisma.orderMessage.updateMany({
      where: { ...stuck, channel: 'sms' },
      data: { status: 'failed', error: 'Stopped while it was being sent' },
    });
    if (count > 0)
      this.logger.error(`${count} order SMS may not have been sent`);
    // The mail queue takes the same message only once.
    await this.prisma.orderMessage.updateMany({
      where: { ...stuck, channel: 'email' },
      data: { status: 'pending' },
    });
    const waiting = await this.prisma.orderMessage.findMany({
      where: { status: 'pending', updatedAt: { lt: ago(2 * MINUTE) } },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
      take: 500,
    });
    await this.messages.enqueue(waiting.map(({ id }) => id));
  }

  /** What becomes due at some moment. One that fails doesn't stop the others. */
  async doWhatIsDue(): Promise<void> {
    const results = await Promise.allSettled([
      this.products.publishDue(),
      this.unfinished.tellStaff(),
      this.tasks.remind(),
      this.expenses.addDue(),
      this.videos.startWaiting(),
    ]);
    const failed = results.flatMap((result) =>
      result.status === 'rejected' ? [result.reason as Error] : [],
    );
    if (failed.length > 0)
      throw new Error(failed.map(({ message }) => message).join('; '));
  }

  /** The bin and the bell keep things for 30 days. */
  async emptyBin(): Promise<void> {
    await this.items.purge();
    await this.notifications.removeOld();
  }

  /**
   * Bags nobody touched for 30 days, and checkouts nobody goes on with. Those with a phone number
   * stay a week, so staff can call; then the person's details are gone.
   */
  async removeOldBags(): Promise<void> {
    await this.prisma.cart.deleteMany({ where: { expiresAt: { lt: ago(0) } } });
    await this.prisma.checkout.deleteMany({
      where: {
        OR: [
          {
            status: 'open',
            phone: null,
            updatedAt: { lt: ago(OPEN_CHECKOUTS_KEPT) },
          },
          {
            status: 'open',
            phone: { not: null },
            holdStartedAt: { lt: ago(UNFINISHED_KEPT) },
          },
          { status: 'placed', updatedAt: { lt: ago(PLACED_CHECKOUTS_KEPT) } },
        ],
      },
    });
  }

  /** Uploads nobody finished for a day, and videos the home page hasn't had for a week. */
  async removeOldVideos(): Promise<void> {
    await this.videos.removeOld();
  }

  /**
   * Photos a browser put in the bucket that nobody confirmed. A confirmed photo is in the photo
   * library, and stays until staff delete it.
   */
  async removeUnconfirmedUploads(): Promise<void> {
    const { entries } = await this.disk.list({ prefix: PENDING_PREFIX });
    await this.disk.delete(
      entries
        .filter(({ lastModified }) => lastModified < ago(UNCONFIRMED_KEPT))
        .map(({ key }) => key),
    );
  }
}
