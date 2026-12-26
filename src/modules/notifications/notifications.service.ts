import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service.js';
import { DAY } from '../../core/time/dhaka-day.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { NotificationKind } from '../../generated/prisma/enums.js';
import { may, type SignedInStaff } from '../staff/staff.guard.js';
import { AUDIENCE } from './notify.js';

const SHOWN = 20;
const KEPT = 30 * DAY;

/** The bell. Every open tab asks once a minute, so it is two small queries. */
@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async newest(
    staff: SignedInStaff,
    readAt: Date = staff.staff.notificationsReadAt,
  ) {
    const where = theirs(staff);
    const [items, unread] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: [{ at: 'desc' }, { id: 'desc' }],
        take: SHOWN,
      }),
      this.prisma.notification.count({
        where: { ...where, at: { gt: readAt } },
      }),
    ]);
    return {
      unread,
      items: items.map(({ id, kind, targetId, label, at }) => ({
        id,
        kind,
        targetId,
        label,
        at: at.toISOString(),
        unread: at > readAt,
      })),
    };
  }

  /** Never further than now, and never back. */
  async read(staff: SignedInStaff, upTo: Date) {
    const now = new Date();
    const until = upTo < now ? upTo : now;
    const { id, notificationsReadAt: before } = staff.staff;
    await this.prisma.staff.updateMany({
      where: { id, notificationsReadAt: { lt: until } },
      data: { notificationsReadAt: until },
    });
    return this.newest(staff, until > before ? until : before);
  }

  async removeOld(): Promise<void> {
    await this.prisma.notification.deleteMany({
      where: { at: { lt: new Date(Date.now() - KEPT) } },
    });
  }
}

/** Their own, and those of every kind their role hears about. */
function theirs(staff: SignedInStaff): Prisma.NotificationWhereInput {
  const kinds = Object.entries(AUDIENCE).flatMap(([kind, permission]) =>
    may(staff, permission) ? [kind as NotificationKind] : [],
  );
  return {
    OR: [{ staffId: staff.staff.id }, { staffId: null, kind: { in: kinds } }],
  };
}
