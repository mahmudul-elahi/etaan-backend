import { execFile, type ChildProcess } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDisk, type StorageDisk } from '@nestjs/storage';
import type { Env } from '../../core/config/env.validation.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { MediaKind, MediaStatus } from '../../generated/prisma/enums.js';
import { ImageOptimizer } from './image-optimizer.service.js';
import { IMMUTABLE, MEDIA_DISK, keyStem } from './media-storage.js';

interface Probe {
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
  hasVideo: boolean;
}

/**
 * The work done for uploaded videos and audio: reads their size and length, makes a poster and
 * thumbnail from a video frame, and re-encodes videos to H.264 MP4 when that makes them smaller.
 * Runs in the worker (MediaVideoWorker, from the `media` queue), never on the request path.
 */
@Injectable()
export class VideoProcessor implements OnModuleDestroy {
  private readonly logger = new Logger(VideoProcessor.name);
  private readonly running = new Set<ChildProcess>();
  private available?: Promise<boolean>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly images: ImageOptimizer,
    @InjectDisk(MEDIA_DISK) private readonly disk: StorageDisk,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** Whether uploads of this kind wait as PROCESSING for a background job. */
  handles(kind: MediaKind): boolean {
    return (
      this.config.get('MEDIA_VIDEO_PROCESSING', { infer: true }) &&
      (kind === MediaKind.VIDEO || kind === MediaKind.AUDIO)
    );
  }

  onModuleDestroy() {
    for (const child of this.running) child.kill('SIGKILL');
  }

  /** Processes one file. Without ffmpeg it is marked READY as uploaded. Throws when processing fails. */
  async process(id: string): Promise<void> {
    if (!(await this.ffmpegAvailable())) {
      await this.prisma.mediaFile.updateMany({
        where: { id, status: MediaStatus.PROCESSING },
        data: { status: MediaStatus.READY },
      });
      return;
    }
    await this.processWithFfmpeg(id);
  }

  /** After the last attempt failed. */
  async markFailed(id: string): Promise<void> {
    await this.prisma.mediaFile.updateMany({
      where: { id, status: MediaStatus.PROCESSING },
      data: { status: MediaStatus.FAILED },
    });
  }

  private ffmpegAvailable(): Promise<boolean> {
    return (this.available ??= Promise.all([
      this.run(this.config.get('FFMPEG_PATH', { infer: true }), ['-version']),
      this.run(this.config.get('FFPROBE_PATH', { infer: true }), ['-version']),
    ]).then(
      () => true,
      () => {
        this.logger.warn(
          'ffmpeg/ffprobe not found: videos are stored as uploaded, without posters',
        );
        return false;
      },
    ));
  }

  private async processWithFfmpeg(id: string) {
    const file = await this.prisma.mediaFile.findUnique({ where: { id } });
    if (!file || file.status !== MediaStatus.PROCESSING) return;

    const dir = await mkdtemp(join(tmpdir(), 'etaan-video-'));
    const stored: string[] = [];
    try {
      const input = join(dir, 'input');
      await pipeline(
        (await this.disk.get(file.key)).body,
        createWriteStream(input),
      );
      let probe = await this.probe(input);
      const update: Record<string, unknown> = {
        width: probe.width,
        height: probe.height,
        durationSeconds: probe.durationSeconds,
        status: MediaStatus.READY,
      };
      if (file.kind !== MediaKind.VIDEO || !probe.hasVideo) {
        await this.prisma.mediaFile.update({ where: { id }, data: update });
        return;
      }

      const stem = keyStem(file.key);

      // Poster: a frame from one second in (or the middle of a shorter clip).
      const frame = join(dir, 'frame.png');
      const at = Math.min(1, (probe.durationSeconds ?? 0) / 2);
      await this.ffmpeg([
        '-ss',
        String(at),
        '-i',
        input,
        '-frames:v',
        '1',
        '-y',
        frame,
      ]);
      const image = await this.images.optimizeBuffer(await readFile(frame));
      update.posterKey = `${stem}-poster.webp`;
      update.thumbnailKey = `${stem}-thumb.webp`;
      await this.disk.put(update.posterKey as string, image.webp, {
        contentType: 'image/webp',
        cacheControl: IMMUTABLE,
      });
      stored.push(update.posterKey as string);
      await this.disk.put(update.thumbnailKey as string, image.thumbnail, {
        contentType: 'image/webp',
        cacheControl: IMMUTABLE,
      });
      stored.push(update.thumbnailKey as string);

      let replaced: string | undefined;
      if (this.config.get('MEDIA_VIDEO_COMPRESS', { infer: true })) {
        const output = join(dir, 'output.mp4');
        const maxHeight = this.config.get('MEDIA_VIDEO_MAX_HEIGHT', {
          infer: true,
        });
        await this.ffmpeg([
          '-i',
          input,
          '-map',
          '0:v:0',
          '-map',
          '0:a:0?',
          // Even dimensions (H.264 needs them), never enlarged.
          '-vf',
          `scale=-2:'min(${maxHeight},ih)':flags=lanczos`,
          '-c:v',
          'libx264',
          '-preset',
          'medium',
          '-crf',
          String(this.config.get('MEDIA_VIDEO_CRF', { infer: true })),
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-b:a',
          '128k',
          // Lets browsers start playing before the whole file is downloaded.
          '-movflags',
          '+faststart',
          '-y',
          output,
        ]);
        const { size } = await stat(output);
        if (size < file.size) {
          // A new key: stored files never change at their URL, which browsers cache for a year.
          const key = `${stem}-v.mp4`;
          await this.disk.put(key, await readFile(output), {
            contentType: 'video/mp4',
            cacheControl: IMMUTABLE,
          });
          stored.push(key);
          probe = await this.probe(output);
          Object.assign(update, {
            key,
            size,
            contentType: 'video/mp4',
            width: probe.width,
            height: probe.height,
          });
          replaced = file.key;
        }
      }

      const result = await this.prisma.mediaFile.updateMany({
        where: { id, status: MediaStatus.PROCESSING },
        data: update,
      });
      if (result.count === 0) {
        // Deleted while it was being processed.
        await this.disk.delete(stored).catch(() => undefined);
        return;
      }
      if (replaced) await this.disk.delete(replaced).catch(() => undefined);
    } catch (error) {
      await this.disk.delete(stored).catch(() => undefined);
      throw error;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  private async probe(path: string): Promise<Probe> {
    const out = await this.run(
      this.config.get('FFPROBE_PATH', { infer: true }),
      [
        '-v',
        'error',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        path,
      ],
    );
    const data = JSON.parse(out) as {
      streams?: {
        codec_type?: string;
        width?: number;
        height?: number;
        side_data_list?: { rotation?: number }[];
      }[];
      format?: { duration?: string };
    };
    const video = data.streams?.find((stream) => stream.codec_type === 'video');
    const duration = Number(data.format?.duration);
    // Phone videos are often stored sideways with a rotation flag; report what the viewer sees.
    const rotated =
      Math.abs(
        video?.side_data_list?.find((side) => side.rotation !== undefined)
          ?.rotation ?? 0,
      ) %
        180 ===
      90;
    return {
      width: (rotated ? video?.height : video?.width) ?? null,
      height: (rotated ? video?.width : video?.height) ?? null,
      durationSeconds: Number.isFinite(duration)
        ? Math.round(duration * 100) / 100
        : null,
      hasVideo: Boolean(video),
    };
  }

  private ffmpeg(args: string[]) {
    return this.run(this.config.get('FFMPEG_PATH', { infer: true }), [
      '-hide_banner',
      '-loglevel',
      'error',
      ...args,
    ]);
  }

  private run(command: string, args: string[]): Promise<string> {
    return new Promise((resolve, reject) => {
      const child = execFile(
        command,
        args,
        { maxBuffer: 16 * 1024 * 1024 },
        (error, stdout, stderr) => {
          this.running.delete(child);
          if (error)
            reject(
              new Error(
                `${command} failed: ${stderr.trim().split('\n').slice(-3).join(' ') || error.message}`,
              ),
            );
          else resolve(stdout);
        },
      );
      this.running.add(child);
    });
  }
}
