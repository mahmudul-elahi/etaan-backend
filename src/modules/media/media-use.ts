import type { Prisma } from '../../generated/prisma/client.js';
import { toFileId } from './media-id.js';

/** What shows a picture: a product, a promotion, a piece of content… */
interface Owner {
  entityType:
    'product' | 'category' | 'content' | 'order' | 'discount' | 'flashSale';
  entityId: string;
  field: string;
}

/**
 * Tells the media library which files something uses, in the transaction that changes it, so nobody
 * deletes them by accident. `med_…` ids; demo pictures have no file and are left out.
 */
export async function recordMediaUse(
  tx: Prisma.TransactionClient,
  { entityType, entityId, field }: Owner,
  mediaIds: string[],
): Promise<void> {
  await tx.mediaUsage.deleteMany({ where: { entityType, entityId } });
  const files = await tx.mediaFile.findMany({
    where: { id: { in: mediaIds.flatMap((id) => toFileId(id) ?? []) } },
    select: { id: true },
  });
  await tx.mediaUsage.createMany({
    data: files.map(({ id }) => ({
      mediaFileId: id,
      entityType,
      entityId,
      field,
    })),
  });
}
