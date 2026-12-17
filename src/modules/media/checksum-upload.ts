import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import type { StoredUpload, UploadStorageEngine } from '@nestjs/storage';

/** An upload as the checksumming engine stores it: with the SHA-256 of its bytes. */
export type ChecksummedUpload = StoredUpload & { checksum: string };

/**
 * Wraps an upload storage engine to compute each file's SHA-256 while it streams in, so big
 * files aren't read a second time. The hash listener is added in the same tick as the engine's
 * own (uploadToDisk subscribes synchronously), so both see every chunk; the original stream is
 * left in place because the engine also reads its `limit` event and `truncated` flag.
 */
export function withChecksum(engine: UploadStorageEngine): UploadStorageEngine {
  return {
    _handleFile(req, file, callback) {
      const hash = createHash('sha256');
      (file.stream as Readable).on('data', (chunk: Buffer) =>
        hash.update(chunk),
      );
      engine._handleFile(req, file, (error, info) =>
        callback(
          error,
          error
            ? info
            : ({
                ...info,
                checksum: hash.digest('hex'),
              } as Partial<StoredUpload>),
        ),
      );
    },
    _removeFile(req, file, callback) {
      engine._removeFile(req, file, callback);
    },
  };
}
