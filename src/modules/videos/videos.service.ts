import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDisk, type StorageDisk } from '@nestjs/storage';
import { z } from 'zod';
import type { Env } from '../../core/config/env.validation.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { newId } from '../../core/store-api/new-id.js';
import {
  badChoice,
  conflict,
  notFound,
  StoreError,
  unavailable,
} from '../../core/store-api/store-error.js';
import { DAY } from '../../core/time/dhaka-day.js';
import type { Prisma, Video } from '../../generated/prisma/client.js';
import { MediaQueue } from '../media/media-queue.js';
import { MEDIA_DISK } from '../media/media-storage.js';
import { hasRoom } from './disk-room.js';
import {
  filesOf,
  MAX_VIDEO_BYTES,
  PART_BYTES,
  partKey,
  PARTS_PREFIX,
  partsOf,
  toVideo,
  VIDEO_ID,
  videoOfPart,
} from './video-files.js';

export const videoAnnouncedSchema = z.object({
  contentType: z.enum(['video/mp4', 'video/quicktime']),
  bytes: z.int().min(1).max(MAX_VIDEO_BYTES),
});
export const videoPartSchema = z.object({
  contentType: z.literal('application/octet-stream'),
  data: z.base64(),
});

const UNFINISHED_KEPT = DAY;
const UNUSED_KEPT = 7 * DAY;

const partCount = (bytes: number) => Math.ceil(bytes / PART_BYTES);
const ago = (ms: number) => new Date(Date.now() - ms);
const noVideo = () => notFound('This video does not exist.');

/**
 * Videos for the home page: announce, send the pieces, complete, and ask until it is ready. The
 * worker converts them (VideoConverter). Pieces wait on the media disk, which both can reach.
 */
@Injectable()
export class VideosService {
  private readonly logger = new Logger(VideosService.name);
  /** Where the pieces are written, when that is a disk of this server. */
  private readonly folder: string | null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: MediaQueue,
    @InjectDisk(MEDIA_DISK) private readonly disk: StorageDisk,
    config: ConfigService<Env, true>,
  ) {
    this.folder =
      config.get('MEDIA_DISK', { infer: true }) === 'local'
        ? config.get('MEDIA_LOCAL_ROOT', { infer: true })
        : null;
  }

  async announce({ bytes }: z.output<typeof videoAnnouncedSchema>) {
    if (this.folder && !(await hasRoom(this.folder, bytes))) {
      this.logger.error('Too little free disk space for a video');
      throw unavailable('There is no room for a video now.');
    }
    const { id } = await this.prisma.video.create({
      data: { id: newId('vid'), bytes },
    });
    return { videoId: id, partBytes: PART_BYTES, parts: partCount(bytes) };
  }

  /** One piece. When it comes twice, the last one counts. */
  async receive(videoId: string, part: string, data: Buffer): Promise<void> {
    const video = await this.find(videoId);
    const n = /^[1-9]\d{0,3}$/.test(part) ? Number(part) : 0;
    if (n < 1 || n > partCount(video.bytes)) throw badChoice('n');
    if (data.length < 1 || data.length > PART_BYTES) throw badChoice('data');
    if (video.status !== 'uploading')
      throw conflict('VIDEO_COMPLETED', 'This video has all its pieces.');
    await this.disk.put(partKey(videoId, n), data);
  }

  /** Every piece is here: the work starts. Asking twice is fine. */
  async complete(videoId: string) {
    const video = await this.find(videoId);
    if (video.status === 'uploading') {
      await this.assertWhole(video);
      const { count } = await this.prisma.video.updateMany({
        where: { id: videoId, status: 'uploading' },
        data: { status: 'processing', unusedSince: new Date() },
      });
      if (count > 0)
        await this.queue.convertVideo(videoId).catch((error: Error) =>
          // `startWaiting` tries again within a minute.
          this.logger.error(`Could not queue ${videoId}: ${error.message}`),
        );
    }
    return toVideo(await this.find(videoId));
  }

  /** From its last piece on. An unfinished upload isn't a video yet. */
  async one(videoId: string) {
    const video = await this.find(videoId);
    if (video.status === 'uploading') throw noVideo();
    return toVideo(video);
  }

  /**
   * Puts every unfinished conversion in the queue, where it is only once: after a restart, after an
   * error, and when the queue lost it.
   */
  async startWaiting(): Promise<void> {
    const waiting = await this.prisma.video.findMany({
      where: { status: 'processing' },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });
    for (const { id } of waiting) await this.queue.convertVideo(id);
  }

  /** Uploads nobody finished, and videos no saved home page has had for a week. */
  async removeOld(): Promise<void> {
    const old = {
      OR: [
        { status: 'uploading', createdAt: { lt: ago(UNFINISHED_KEPT) } },
        {
          status: { in: ['ready', 'failed'] },
          unusedSince: { lt: ago(UNUSED_KEPT) },
        },
      ],
    } satisfies Prisma.VideoWhereInput;
    const videos = await this.prisma.video.findMany({
      where: old,
      select: { id: true },
    });
    for (const { id } of videos) await this.remove(id, old);
    await this.removeStrayParts();
  }

  /** The video, its files and its pictures, unless it was put on the home page a moment ago. */
  private async remove(id: string, old: Prisma.VideoWhereInput) {
    const pictures = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.video.deleteMany({ where: { id, ...old } });
      if (count === 0) return null;
      const use = { entityType: 'video', entityId: id };
      const files = await tx.mediaFile.findMany({
        where: { usages: { some: use } },
        select: { id: true, key: true },
      });
      await tx.mediaUsage.deleteMany({ where: use });
      await tx.mediaFile.deleteMany({
        where: { id: { in: files.map((file) => file.id) } },
      });
      return files.map(({ key }) => key);
    });
    if (!pictures) return;
    await this.disk.delete(pictures);
    await this.removeFiles(filesOf(id), partsOf(id));
  }

  /** Everything under these prefixes. */
  async removeFiles(...prefixes: string[]): Promise<void> {
    for (const prefix of prefixes) {
      const keys: string[] = [];
      for await (const { key } of this.disk.listAll({ prefix })) keys.push(key);
      if (keys.length > 0) await this.disk.delete(keys);
    }
  }

  /** Pieces that arrived late, or that couldn't be deleted in time. */
  private async removeStrayParts() {
    const old: string[] = [];
    for await (const { key, lastModified } of this.disk.listAll({
      prefix: PARTS_PREFIX,
    }))
      if (lastModified < ago(UNFINISHED_KEPT)) old.push(key);
    if (old.length === 0) return;
    const needed = await this.prisma.video.findMany({
      where: {
        id: { in: [...new Set(old.map(videoOfPart))] },
        status: { in: ['uploading', 'processing'] },
      },
      select: { id: true },
    });
    const ids = new Set(needed.map(({ id }) => id));
    await this.disk.delete(old.filter((key) => !ids.has(videoOfPart(key))));
  }

  private async find(videoId: string): Promise<Video> {
    const video = VIDEO_ID.test(videoId)
      ? await this.prisma.video.findUnique({ where: { id: videoId } })
      : null;
    if (!video) throw noVideo();
    return video;
  }

  private async assertWhole({ id, bytes }: Video) {
    const sizes = new Map<string, number>();
    for await (const { key, size } of this.disk.listAll({
      prefix: partsOf(id),
    }))
      sizes.set(key, size);
    const missing: number[] = [];
    let total = 0;
    for (let n = 1; n <= partCount(bytes); n++) {
      const size = sizes.get(partKey(id, n));
      if (size === undefined) missing.push(n);
      else total += size;
    }
    if (missing.length === 0 && total === bytes) return;
    throw new StoreError(
      422,
      'VALIDATION_FAILED',
      missing.length > 0
        ? `Missing pieces: ${missing.join(', ')}.`
        : `The pieces are ${total} bytes together, not ${bytes}.`,
      { fieldErrors: { parts: ['invalid'] } },
    );
  }
}
