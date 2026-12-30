import type { Prisma, Video } from '../../generated/prisma/client.js';

type Tx = Prisma.TransactionClient;

/** These videos, by their id. Unfinished uploads don't count as videos. */
export async function videosById(
  db: Tx,
  ids: string[],
): Promise<Map<string, Video>> {
  if (ids.length === 0) return new Map();
  const videos = await db.video.findMany({
    where: { id: { in: ids }, status: { not: 'uploading' } },
  });
  return new Map(videos.map((video) => [video.id, video]));
}

/**
 * Tells which videos the home page has, in the transaction that saves it: the others are deleted 7
 * days after they were last on it. False when one of them is gone.
 */
export async function recordVideoUse(tx: Tx, ids: string[]): Promise<boolean> {
  const wanted = [...new Set(ids)];
  const { count } = await tx.video.updateMany({
    where: { id: { in: wanted }, status: { not: 'uploading' } },
    data: { unusedSince: null },
  });
  await tx.video.updateMany({
    where: { id: { notIn: wanted }, unusedSince: null },
    data: { unusedSince: new Date() },
  });
  return count === wanted.length;
}
