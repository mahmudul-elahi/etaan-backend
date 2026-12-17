import type { UploadFileInfo } from '@nestjs/storage';
import {
  cleanFileName,
  detectMediaType,
  mediaKind,
  withExtension,
} from '@src/modules/media/media-types.js';

const info = (mimetype = 'application/octet-stream') =>
  ({
    fieldname: 'files',
    originalname: 'x',
    mimetype,
    contentType: undefined,
    extension: '',
  }) as UploadFileInfo;
const bytes = (...parts: (string | number[])[]) =>
  Buffer.concat(
    parts.map((part) =>
      typeof part === 'string'
        ? Buffer.from(part, 'latin1')
        : Buffer.from(part),
    ),
  );

describe('detectMediaType', () => {
  it.each([
    ['MP4', bytes([0, 0, 0, 0x18], 'ftypisom'), 'video/mp4'],
    ['QuickTime', bytes([0, 0, 0, 0x14], 'ftypqt  '), 'video/quicktime'],
    ['M4A', bytes([0, 0, 0, 0x20], 'ftypM4A '), 'audio/mp4'],
    ['WebM', bytes([0x1a, 0x45, 0xdf, 0xa3], 'xx\x42\x82webm'), 'video/webm'],
    ['AVI', bytes('RIFF', [0, 0, 0, 0], 'AVI '), 'video/x-msvideo'],
    ['WAV', bytes('RIFF', [0, 0, 0, 0], 'WAVE'), 'audio/wav'],
    ['MP3', bytes('ID3', [3, 0]), 'audio/mpeg'],
    ['Ogg', bytes('OggS'), 'audio/ogg'],
  ])('recognizes %s', (_, sample, type) => {
    expect(detectMediaType(sample, info())).toBe(type);
  });

  it('names an Office document only when the bytes are a ZIP', () => {
    const docx =
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    expect(detectMediaType(bytes('PK\x03\x04'), info(docx))).toBe(docx);
    expect(detectMediaType(bytes('<html>'), info(docx))).toBeUndefined();
  });

  it('leaves unknown bytes unknown, whatever the client claims', () => {
    expect(
      detectMediaType(bytes('<svg onload=alert(1)>'), info('image/png')),
    ).toBeUndefined();
  });
});

describe('mediaKind', () => {
  it.each([
    ['image/webp', 'IMAGE'],
    ['video/mp4', 'VIDEO'],
    ['audio/mpeg', 'AUDIO'],
    ['application/pdf', 'DOCUMENT'],
    ['application/octet-stream', 'OTHER'],
  ])('%s is %s', (type, kind) => {
    expect(mediaKind(type)).toBe(kind);
  });
});

describe('cleanFileName', () => {
  it('drops folders and control characters', () => {
    expect(cleanFileName('../../etc/pass\u0000wd')).toBe('passwd');
    expect(cleanFileName('C:\\Users\\me\\photo.jpg')).toBe('photo.jpg');
  });

  it('restores UTF-8 names that multer read as Latin-1', () => {
    const latin1 = Buffer.from('ছবি.jpg', 'utf8').toString('latin1');
    expect(cleanFileName(latin1)).toBe('ছবি.jpg');
  });

  it('falls back to "file" for an empty name', () => {
    expect(cleanFileName('  ')).toBe('file');
  });
});

describe('withExtension', () => {
  it('replaces or adds the extension', () => {
    expect(withExtension('banner.final.png', '.webp')).toBe(
      'banner.final.webp',
    );
    expect(withExtension('banner', '.webp')).toBe('banner.webp');
  });
});
