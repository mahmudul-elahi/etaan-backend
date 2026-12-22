/**
 * Seeds the database: `npm run db:seed`. Safe to run repeatedly: existing rows are kept,
 * missing ones created. Each part lives in prisma/seeds/<name>.seed.ts; add new ones here.
 * Demo data (products, staff, customers, orders) is skipped when NODE_ENV=production and by
 * `npm run db:seed:base`.
 */
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { seedAdmins } from './seeds/admins.seed.js';
import { seedDemoAudit } from './seeds/audit.seed.js';
import { seedDemoOrders } from './seeds/orders.seed.js';
import { seedShop } from './seeds/shop.seed.js';
import { seedDemoStaff } from './seeds/staff.seed.js';
import { seedStorefront } from './seeds/storefront.seed.js';
import { seedDemoUsers } from './seeds/users.seed.js';

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is not set');
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });
  try {
    await seedAdmins(prisma);
    await seedShop(prisma);
    const baseOnly = process.argv.includes('--base');
    if (process.env.NODE_ENV !== 'production' && !baseOnly) {
      await seedDemoUsers(prisma);
      await seedDemoStaff(prisma);
      await seedStorefront(prisma);
      await seedDemoOrders(prisma);
      await seedDemoAudit(prisma);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
