import type {
  Prisma,
  PrismaClient,
} from '../../src/generated/prisma/client.js';
import type { AuditAction } from '../../src/generated/prisma/enums.js';

const HOUR = 3_600_000;

interface Sample {
  staff: string;
  action: AuditAction;
  type: string;
  /** Not for the order: that is a demo order on its way. */
  label?: string;
  change?: { field: string; before: string; after: string };
}

/** The storefront mock's sample entries, the newest first. */
const SAMPLES: Sample[] = [
  {
    staff: 'stf_catalog',
    action: 'updated',
    type: 'product',
    label: 'Linen Kurta',
    change: { field: 'price', before: '৳2,450', after: '৳2,250' },
  },
  {
    staff: 'stf_orders',
    action: 'changedStatus',
    type: 'order',
    change: { field: 'status', before: 'Confirmed', after: 'Shipped' },
  },
  {
    staff: 'stf_content',
    action: 'created',
    type: 'banner',
    label: 'Winter collection',
  },
  {
    staff: 'stf_catalog',
    action: 'updated',
    type: 'inventory',
    label: 'Denim Jacket · M',
    change: { field: 'stock', before: '4', after: '16' },
  },
  {
    staff: 'stf_support',
    action: 'changedStatus',
    type: 'return',
    label: 'Return #R-2207',
    change: { field: 'status', before: 'Requested', after: 'Approved' },
  },
];

/** "Recent activity" for the console: one entry every three hours before now, added once. */
export async function seedDemoAudit(prisma: PrismaClient): Promise<void> {
  const staff = await prisma.staff.findMany({
    where: { id: { in: SAMPLES.map((sample) => sample.staff) } },
  });
  const shipped = await prisma.order.findFirst({
    where: { id: { startsWith: 'demo-' }, status: 'shipped' },
    orderBy: { placedAt: 'desc' },
  });
  const now = Date.now();
  const data = SAMPLES.flatMap(
    (sample, index): Prisma.AuditEntryCreateManyInput[] => {
      const actor = staff.find(({ id }) => id === sample.staff);
      const entity = sample.label
        ? { id: `seed-${index + 1}`, label: sample.label }
        : shipped && { id: shipped.id, label: `Order ${shipped.number}` };
      if (!actor || !entity) return [];
      return [
        {
          // Fixed, so running it again adds nothing.
          id: `00000000-0000-4000-8000-00000000000${index + 1}`,
          at: new Date(now - (index + 1) * 3 * HOUR),
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          action: sample.action,
          entityType: sample.type,
          entityId: entity.id,
          entityLabel: entity.label,
          changes: sample.change ? [sample.change] : [],
        },
      ];
    },
  );
  const { count } = await prisma.auditEntry.createMany({
    data,
    skipDuplicates: true,
  });
  console.log(`audit     ${count} sample entries added`);
}
