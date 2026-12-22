import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { Role } from '../../src/generated/prisma/enums.js';

const USER_COUNT = 10;

/**
 * Demo users user01..user10@etaan.test. `.test` is a reserved domain, so these addresses can
 * never reach a real inbox; in development their sign-in codes are printed to the app log.
 */
export async function seedDemoUsers(prisma: PrismaClient): Promise<void> {
  for (let i = 1; i <= USER_COUNT; i++) {
    const email = `user${String(i).padStart(2, '0')}@etaan.test`;
    await prisma.user.upsert({
      where: { email },
      update: {},
      create: { email, role: Role.USER },
    });
    console.log(`user   ${email}`);
  }
  // The storefront's demo customers: one with a name, one who still has to fill it in.
  await prisma.user.upsert({
    where: { email: 'demo@example.com' },
    update: {},
    create: {
      email: 'demo@example.com',
      firstName: 'Demo',
      lastName: 'Customer',
      emailVerified: true,
    },
  });
  await prisma.user.upsert({
    where: { phone: '+8801711000001' },
    update: {},
    create: { phone: '+8801711000001', phoneVerified: true },
  });
}
