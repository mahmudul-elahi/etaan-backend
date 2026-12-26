import type { Prisma } from '../../generated/prisma/client.js';
import type { NotificationKind } from '../../generated/prisma/enums.js';
import type { Permission } from '../staff/permissions.js';

export interface News {
  kind: NotificationKind;
  /** What it opens. */
  targetId: string;
  /** Never a name, a phone number or an address of a customer. */
  label: string;
  /** Only for this person; left out: for everyone with the right in AUDIENCE. */
  staffId?: string;
}

/** Who hears about what. Tasks are for one person. */
export const AUDIENCE: Record<Exclude<NotificationKind, 'task'>, Permission> = {
  order: 'orders.view',
  lowStock: 'inventory.edit',
  refund: 'returns.approve',
  payout: 'billing.settle',
  unfinished: 'orders.notes',
};

/** Rings the bell. In the transaction of what it is about. */
export async function notify(
  tx: Prisma.TransactionClient,
  ...news: News[]
): Promise<void> {
  await tx.notification.createMany({
    data: news.map(({ label, ...rest }) => ({
      ...rest,
      label: label.slice(0, 200),
    })),
  });
}
