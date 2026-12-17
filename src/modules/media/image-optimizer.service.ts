import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Readable } from 'node:stream';
import sharp from 'sharp';
import type { Env } from '../../core/config/env.validation.js';

export interface OptimizedImage {
  webp: Buffer;
  thumbnail: Buffer;
  width: number;
  height: number;
}

/** Converts images to WebP: auto-rotated from the camera's orientation, shrunk to fit, metadata (GPS etc.) stripped. */
@Injectable()
export class ImageOptimizer {
  private readonly maxSize: number;
  private readonly quality: number;
  private readonly thumbnailSize: number;

  constructor(config: ConfigService<Env, true>) {
    this.maxSize = config.get('MEDIA_IMAGE_MAX_SIZE', { infer: true });
    this.quality = config.get('MEDIA_IMAGE_QUALITY', { infer: true });
    this.thumbnailSize = config.get('MEDIA_THUMBNAIL_SIZE', { infer: true });
  }

  /** Rejects when the bytes aren't an image sharp can decode. */
  async optimize(input: Readable): Promise<OptimizedImage> {
    // animated: GIFs and animated WebPs stay animated.
    const pipeline = sharp({ animated: true })
      .rotate()
      .resize({
        width: this.maxSize,
        height: this.maxSize,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: this.quality, effort: 4 });
    input.once('error', (error) => pipeline.destroy(error));
    input.pipe(pipeline);
    const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });

    const thumbnail = await sharp(data)
      .resize({
        width: this.thumbnailSize,
        height: this.thumbnailSize,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: this.quality })
      .toBuffer();

    // For an animation, height is all frames stacked; pageHeight is one frame's.
    return {
      webp: data,
      thumbnail,
      width: info.width,
      height: info.pageHeight ?? info.height,
    };
  }
}
