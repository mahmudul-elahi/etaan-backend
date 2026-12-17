import type { INormalizedReadChunkOptions } from './types.js';
/** Validate a byte length or position before using it in buffer calculations. */
export declare function validateLength(value: number, name: string): void;
/** Reject reading backwards from a source without random access. */
export declare function validateForward(position: number, currentPosition: number): void;
/** Return the number of bytes read, rejecting a short read unless `mayBeLess` is set. */
export declare function checkBytesRead(bytesRead: number, options: INormalizedReadChunkOptions): number;
