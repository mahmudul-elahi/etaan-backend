import type { UploadFileInfo } from '@nestjs/storage';
import { MediaKind } from '../../generated/prisma/enums.js';

const ascii = (bytes: Buffer, start: number, end: number) =>
  bytes.subarray(start, end).toString('latin1');

/**
 * File types identified from their first bytes, for what @nestjs/storage doesn't detect itself
 * (it does JPEG, PNG, GIF, WebP, AVIF, HEIC and PDF). Never trusts the client's declared type,
 * except to name a ZIP-based Office document. Unknown files are stored as application/octet-stream
 * and always downloaded, never displayed, so a disguised HTML or SVG file can't run in the browser.
 */
export function detectMediaType(
  bytes: Buffer,
  file: UploadFileInfo,
): string | undefined {
  if (bytes.length >= 12 && ascii(bytes, 4, 8) === 'ftyp') {
    const brand = ascii(bytes, 8, 12);
    if (brand === 'qt  ') return 'video/quicktime';
    if (brand.startsWith('M4A') || brand.startsWith('M4B')) return 'audio/mp4';
    if (brand.startsWith('3g')) return 'video/3gpp';
    return 'video/mp4';
  }
  if (bytes.length >= 4 && bytes.readUInt32BE(0) === 0x1a45dfa3) {
    return ascii(bytes, 0, Math.min(bytes.length, 64)).includes('webm')
      ? 'video/webm'
      : 'video/x-matroska';
  }
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF') {
    if (ascii(bytes, 8, 12) === 'AVI ') return 'video/x-msvideo';
    if (ascii(bytes, 8, 12) === 'WAVE') return 'audio/wav';
  }
  if (ascii(bytes, 0, 4) === 'OggS') return 'audio/ogg';
  if (ascii(bytes, 0, 4) === 'fLaC') return 'audio/flac';
  if (
    ascii(bytes, 0, 3) === 'ID3' ||
    (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe0) === 0xe0)
  )
    return 'audio/mpeg';
  if (ascii(bytes, 0, 4) === 'PK\x03\x04') {
    return file.mimetype.startsWith(
      'application/vnd.openxmlformats-officedocument.',
    )
      ? file.mimetype
      : 'application/zip';
  }
  return undefined;
}

/** Types sharp converts to WebP. HEIC may fail to decode (sharp's prebuilt binary has no HEVC); it's then kept as uploaded. */
const OPTIMIZABLE = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/heic',
]);

export const isOptimizableImage = (contentType: string) =>
  OPTIMIZABLE.has(contentType.split(';')[0]!);

export function mediaKind(contentType: string): MediaKind {
  if (contentType.startsWith('image/')) return MediaKind.IMAGE;
  if (contentType.startsWith('video/')) return MediaKind.VIDEO;
  if (contentType.startsWith('audio/')) return MediaKind.AUDIO;
  if (
    contentType === 'application/pdf' ||
    contentType === 'application/zip' ||
    contentType.startsWith('text/') ||
    contentType.startsWith('application/vnd.openxmlformats-officedocument.')
  ) {
    return MediaKind.DOCUMENT;
  }
  return MediaKind.OTHER;
}

/**
 * A safe display name from the client's file name: no folders, no control characters, at most
 * 255 characters. Multer reads multipart file names as Latin-1; this restores UTF-8 (Bangla, emoji).
 */
export function cleanFileName(originalName: string): string {
  const utf8 = Buffer.from(originalName, 'latin1').toString('utf8');
  const name = (utf8.includes('\uFFFD') ? originalName : utf8)
    .split(/[\\/]/)
    .pop()!
    // oxlint-disable-next-line no-control-regex -- stripping control characters is the point
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 255);
  return name || 'file';
}

/** The name with its extension replaced, e.g. photo.jpg → photo.webp. */
export const withExtension = (name: string, extension: string) =>
  `${name.replace(/\.[^.]*$/, '') || name}${extension}`;
