import { randomBytes } from 'node:crypto';

/** "ord_9f2c…": random, so an id can't be guessed from another one. */
export const newId = (prefix: string) =>
  `${prefix}_${randomBytes(12).toString('hex')}`;
