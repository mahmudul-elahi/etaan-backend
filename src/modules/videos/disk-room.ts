import { statfs } from 'node:fs/promises';

/** Never touched: the database is on the same disk. */
const RESERVE = 1024 ** 3;

/** Whether this many bytes fit in the folder's disk, with some to spare. */
export async function hasRoom(folder: string, bytes: number): Promise<boolean> {
  const { bavail, bsize } = await statfs(folder);
  return bavail * bsize > bytes + RESERVE;
}
