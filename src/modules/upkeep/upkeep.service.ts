import { Injectable, Logger } from '@nestjs/common';
import { InjectDisk, type StorageDisk } from '@nestjs/storage';
import { PrismaService } from '../../core/database/prisma.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { DAY } from '../../core/time/dhaka-day.js';
import { toMediaId } from '../media/media-id.js';
import { MediaFilesService } from '../media/media-files.service.js';
import { MEDIA_DISK, PENDING_PREFIX } from '../media/media-storage.js';
import { OrderMessagesService } from '../orders/order-messages.service.js';
import { StorefrontCacheService } from '../storefront-cache/storefront-cache.service.js';
import { priceTags } from '../storefront-cache/storefront-cache.js';

const MINUTE = 60_000;
const SALES_SEEN = 'upkeep:flash-sales-seen';
/** Further back than this, the storefront's pages have run out by themselves. */
const LONGEST_LOOK_BACK = DAY;

const OPEN_CHECKOUTS_KEPT = DAY;
/** The order page is what people come back to; a retry of "place order" comes within minutes. */
const PLACED_CHECKOUTS_KEPT = 7 * DAY;
const UNUSED_PHOTOS_KEPT = 7 * DAY;
/** The most photos one run deletes. */
const PHOTO_BATCH = 200;

const ago = (ms: number) => new Date(Date.now() - ms);

/** What has to happen without anyone asking for it. Every task can run twice, or late. */
@Injectable()
export class UpkeepService {
  private readonly logger = new Logger(UpkeepService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly storefront: StorefrontCacheService,
    private readonly messages: OrderMessagesService,
    private readonly files: MediaFilesService,
    @InjectDisk(MEDIA_DISK) private readonly disk: StorageDisk,
  ) {}

  /** A flash sale that began or ended since the last look: the shop's cached prices are wrong. */
  async refreshFlashSales(): Promise<void> {
    const now = Date.now();
    const seen = Number(await this.redis.get(SALES_SEEN)) || now - 5 * MINUTE;
    const since = {
      gt: new Date(Math.max(seen, now - LONGEST_LOOK_BACK)),
      lte: new Date(now),
    };
    const items = await this.prisma.flashSaleItem.findMany({
      where: { flashSale: { OR: [{ startsAt: since }, { endsAt: since }] } },
      select: { productId: true },
    });
    await this.storefront.refresh(
      items.flatMap(({ productId }) => priceTags(productId)),
    );
    await this.redis.set(SALES_SEEN, String(now), 2 * LONGEST_LOOK_BACK);
  }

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

  /** Bags nobody touched for 30 days, and checkouts nobody goes on with. */
  async removeOldBags(): Promise<void> {
    await this.prisma.cart.deleteMany({ where: { expiresAt: { lt: ago(0) } } });
    await this.prisma.checkout.deleteMany({
      where: {
        OR: [
          { status: 'open', updatedAt: { lt: ago(OPEN_CHECKOUTS_KEPT) } },
          { status: 'placed', updatedAt: { lt: ago(PLACED_CHECKOUTS_KEPT) } },
        ],
      },
    });
  }

  /**
   * Photos the product editor uploaded that no product and no order uses. Only those: files of the
   * media library stay until someone deletes them.
   */
  async removeUnusedPhotos(): Promise<void> {
    const unused = await this.prisma.mediaFile.findMany({
      where: {
        name: { startsWith: 'med_' },
        folderId: null,
        uploadedById: null,
        createdAt: { lt: ago(UNUSED_PHOTOS_KEPT) },
        usages: { none: {} },
      },
      orderBy: { createdAt: 'asc' },
      take: PHOTO_BATCH,
    });
    // Named by hand, or on a product all the same.
    const uploads = unused.filter(
      ({ id, name }) => name === `${toMediaId(id)}.webp`,
    );
    const ids = uploads.map(({ id }) => toMediaId(id));
    const used = new Set(
      [
        await this.prisma.productPhoto.findMany({
          where: { mediaId: { in: ids } },
          select: { mediaId: true },
        }),
        await this.prisma.orderLine.findMany({
          where: { mediaId: { in: ids } },
          select: { mediaId: true },
        }),
      ].flatMap((rows) => rows.map(({ mediaId }) => mediaId)),
    );
    const files = uploads.filter(({ id }) => !used.has(toMediaId(id)));
    await this.files.remove(files, false);
    if (files.length > 0)
      this.logger.log(`Removed ${files.length} unused product photos`);
    await this.removeUnconfirmedUploads();
  }

  /** Photos a browser put in the bucket that nobody confirmed. */
  private async removeUnconfirmedUploads(): Promise<void> {
    const { entries } = await this.disk.list({ prefix: PENDING_PREFIX });
    await this.disk.delete(
      entries
        .filter(({ lastModified }) => lastModified < ago(DAY))
        .map(({ key }) => key),
    );
  }
}
