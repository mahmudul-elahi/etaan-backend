import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDisk, type StorageDisk } from '@nestjs/storage';
import type { Env } from '../../core/config/env.validation.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import type { Prisma, Video } from '../../generated/prisma/client.js';
import type { VideoProblem } from '../../generated/prisma/enums.js';
import { photoKey } from '../catalog/product-facts.js';
import { ImageOptimizer } from '../media/image-optimizer.service.js';
import { toMediaId } from '../media/media-id.js';
import { IMMUTABLE, MEDIA_DISK } from '../media/media-storage.js';
import { hasRoom } from './disk-room.js';
import {
  fileKey,
  filesOf,
  newFileId,
  PART_BYTES,
  partKey,
  partsOf,
  type StoredCut,
} from './video-files.js';
import {
  CODECS,
  CUTS,
  encodeArgs,
  filmIn,
  isTooLong,
  MASTER_BYTES_PER_SECOND,
  masterArgs,
  MAX_SECONDS,
  pictureArgs,
  probeArgs,
  typeOf,
  type CutName,
  type Film,
} from './video-recipe.js';
import { VideosService } from './videos.service.js';

/** For one video, all of its versions together. A minute of 4K HDR takes about 17 minutes on 4 cores of a PC. */
const TIME_LIMIT = 2 * 3_600_000;
/** An error may have been bad luck. */
const TRIES = 2;
/** A video that takes the whole worker down each time must not do so for ever. */
const MAX_STARTS = 5;

/** The film itself is the problem: trying again doesn't help. */
class UnusableFilm extends Error {
  constructor(readonly problem: VideoProblem) {
    super(`Unusable film: ${problem}`);
  }
}

/** The first picture of a version, to be saved as a photo of the media library. */
interface Picture {
  id: string;
  cut: CutName;
  webp: Buffer;
  width: number;
  height: number;
}

/** Makes the four files and two pictures of an uploaded video. Runs in the worker, one at a time. */
@Injectable()
export class VideoConverter implements OnModuleDestroy {
  private readonly logger = new Logger(VideoConverter.name);
  private readonly stopping = new AbortController();
  private readonly ffmpegPath: string;
  private readonly ffprobePath: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly videos: VideosService,
    private readonly images: ImageOptimizer,
    @InjectDisk(MEDIA_DISK) private readonly disk: StorageDisk,
    config: ConfigService<Env, true>,
  ) {
    this.ffmpegPath = config.get('FFMPEG_PATH', { infer: true });
    this.ffprobePath = config.get('FFPROBE_PATH', { infer: true });
  }

  /** The server stops: what runs now starts again afterwards (VideosService.startWaiting). */
  onModuleDestroy() {
    this.stopping.abort();
  }

  async convert(id: string): Promise<void> {
    const { count } = await this.prisma.video.updateMany({
      where: { id, status: 'processing' },
      data: { tries: { increment: 1 } },
    });
    if (count === 0) return;
    const video = await this.prisma.video.findUniqueOrThrow({ where: { id } });
    if (video.tries > MAX_STARTS) return this.giveUp(id, 'failed');

    const limit = AbortSignal.timeout(TIME_LIMIT);
    const signal = AbortSignal.any([this.stopping.signal, limit]);
    // The same folder each time: what a stopped conversion left there is replaced.
    const folder = join(tmpdir(), `etaan-${id}`);
    const started = Date.now();
    try {
      await rm(folder, { recursive: true, force: true });
      await mkdir(folder);
      await this.make(video, folder, signal);
      const seconds = Math.round((Date.now() - started) / 1000);
      this.logger.log(`Converted ${id} in ${seconds} s`);
    } catch (error) {
      if (this.stopping.signal.aborted) throw error;
      await this.videos.removeFiles(filesOf(id));
      if (error instanceof UnusableFilm) return this.giveUp(id, error.problem);
      this.logger.error(
        `Converting ${id} failed (try ${video.tries}): ${(error as Error).message}`,
      );
      if (limit.aborted || video.tries >= TRIES)
        return this.giveUp(id, 'failed');
      throw error;
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
    await this.removeParts(id);
  }

  private async giveUp(id: string, problem: VideoProblem) {
    await this.prisma.video.updateMany({
      where: { id, status: 'processing' },
      data: { status: 'failed', problem },
    });
    await this.removeParts(id);
  }

  /** The hourly clean-up takes what can't be deleted now. */
  private async removeParts(id: string) {
    await this.videos
      .removeFiles(partsOf(id))
      .catch((error: Error) =>
        this.logger.warn(`Pieces of ${id} are still there: ${error.message}`),
      );
  }

  private async make(video: Video, folder: string, signal: AbortSignal) {
    const input = join(folder, 'input');
    await this.assertRoom(folder, video.bytes);
    await this.join(video, input, signal);
    const film = await this.filmAt(input, signal);
    if (!film) throw new UnusableFilm('notVideo');
    if (film.seconds !== null && isTooLong(film.seconds))
      throw new UnusableFilm('tooLong');

    const cuts: Partial<Record<CutName, StoredCut>> = {};
    const pictures: Picture[] = [];
    for (const cut of CUTS) {
      const made = await this.cut(video, cut, film, input, folder, signal);
      cuts[cut] = made.stored;
      pictures.push(made.picture);
    }
    await this.save(video.id, cuts, pictures);
  }

  /** One version: its files and its first picture, on the media disk. */
  private async cut(
    video: Video,
    cut: CutName,
    film: Film,
    input: string,
    folder: string,
    signal: AbortSignal,
  ) {
    await this.assertRoom(
      folder,
      MASTER_BYTES_PER_SECOND * (film.seconds ?? MAX_SECONDS),
    );
    const master = join(folder, `${cut}.mp4`);
    await this.ffmpeg(masterArgs(input, cut, film, master), signal);
    // Now it is certain, whatever the file says.
    const seconds = (await this.filmAt(master, signal))?.seconds;
    if (!seconds) throw new Error('The film has no pictures');
    if (isTooLong(seconds)) throw new UnusableFilm('tooLong');

    const sources: StoredCut['sources'] = [];
    for (const codec of CODECS) {
      const output = join(folder, `${cut}.${codec}.mp4`);
      try {
        await this.ffmpeg(encodeArgs(master, cut, codec, output), signal);
      } catch (error) {
        // Every browser plays the H.264 file, so a film can do without the smaller one.
        if (codec !== 'av1' || signal.aborted) throw error;
        this.logger.warn(
          `${video.id} has no AV1 for ${cut}: ${(error as Error).message}`,
        );
        continue;
      }
      const level = (await this.filmAt(output, signal))?.level ?? null;
      const fileId = newFileId(video, cut, codec);
      await this.disk.put(fileKey(fileId), createReadStream(output), {
        contentType: 'video/mp4',
        cacheControl: IMMUTABLE,
        contentLength: (await stat(output)).size,
        signal,
      });
      sources.push({ fileId, type: typeOf(codec, level) });
    }

    const picture = await this.pictureOf(cut, master, signal);
    await rm(master);
    const { id, width, height } = picture;
    const poster = { mediaId: toMediaId(id), width, height };
    return { stored: { sources, poster }, picture };
  }

  /** Its first picture that isn't black. */
  private async pictureOf(
    cut: CutName,
    master: string,
    signal: AbortSignal,
  ): Promise<Picture> {
    const frame = `${master}.png`;
    await this.ffmpeg(pictureArgs(master, frame, { evenBlack: false }), signal);
    if (!existsSync(frame))
      await this.ffmpeg(
        pictureArgs(master, frame, { evenBlack: true }),
        signal,
      );
    const { webp, width, height } = await this.images.optimizeBuffer(
      await readFile(frame),
    );
    return { id: randomUUID(), cut, webp, width, height };
  }

  private async save(
    id: string,
    { desktop, mobile }: Partial<Record<CutName, StoredCut>>,
    pictures: Picture[],
  ) {
    const contentType = 'image/webp';
    try {
      for (const picture of pictures)
        await this.disk.put(photoKey(picture.id), picture.webp, {
          contentType,
          cacheControl: IMMUTABLE,
        });
      await this.prisma.$transaction(async (tx) => {
        for (const { cut, webp, ...picture } of pictures)
          await tx.mediaFile.create({
            data: {
              ...picture,
              // Not "med_…": those are the photos in the staff's photo library.
              name: `${id}-${cut}.webp`,
              key: photoKey(picture.id),
              contentType,
              kind: 'IMAGE',
              size: webp.length,
              originalSize: webp.length,
              // So nobody deletes it on its own.
              usages: {
                create: { entityType: 'video', entityId: id, field: cut },
              },
            },
          });
        await tx.video.update({
          where: { id, status: 'processing' },
          data: {
            status: 'ready',
            desktop: desktop as unknown as Prisma.InputJsonObject,
            mobile: mobile as unknown as Prisma.InputJsonObject,
          },
        });
      });
    } catch (error) {
      await this.disk.delete(pictures.map((picture) => photoKey(picture.id)));
      throw error;
    }
  }

  /** The pieces, one after the other, as one file. */
  private async join(
    { id, bytes }: Video,
    output: string,
    signal: AbortSignal,
  ) {
    const { disk } = this;
    async function* pieces() {
      for (let n = 1; (n - 1) * PART_BYTES < bytes; n++)
        yield* (await disk.get(partKey(id, n), { signal })).body;
    }
    await pipeline(Readable.from(pieces()), createWriteStream(output), {
      signal,
    });
  }

  private async assertRoom(folder: string, bytes: number) {
    if (!(await hasRoom(folder, bytes)))
      throw new Error('Too little free disk space for a conversion');
  }

  /** Null when ffprobe can't make anything of it, or finds no film. */
  private async filmAt(
    path: string,
    signal: AbortSignal,
  ): Promise<Film | null> {
    const printed = await this.run(
      this.ffprobePath,
      probeArgs(path),
      signal,
    ).catch((error: Error & { code?: unknown }) => {
      // It ran and said no: a number. Otherwise it is missing, or was stopped.
      if (typeof error.code === 'number' && !signal.aborted) return null;
      throw error;
    });
    return printed === null ? null : filmIn(printed);
  }

  private async ffmpeg(args: string[], signal: AbortSignal) {
    // Lowest priority: the queue's other work and the shop go first.
    await this.run(
      'nice',
      [
        '-n',
        '19',
        this.ffmpegPath,
        '-nostdin',
        '-hide_banner',
        '-loglevel',
        'error',
        '-y',
        ...args,
      ],
      signal,
    );
  }

  private run(command: string, args: string[], signal: AbortSignal) {
    return new Promise<string>((resolve, reject) => {
      execFile(
        command,
        args,
        { signal, killSignal: 'SIGKILL', maxBuffer: 16 * 1024 * 1024 },
        (error, stdout, stderr) => {
          if (!error) return resolve(stdout);
          const said = stderr.trim().split('\n').slice(-3).join(' ');
          if (said) error.message = `${command}: ${said}`;
          reject(error);
        },
      );
    });
  }
}
