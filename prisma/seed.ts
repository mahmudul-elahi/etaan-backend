/**
 * Seeds the database: `npm run db:seed`. Safe to run repeatedly: existing rows are kept,
 * missing ones created. Each part lives in prisma/seeds/<name>.seed.ts; add new ones here.
 * Demo data is skipped when NODE_ENV=production.
 */
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { seedAdmins } from './seeds/admins.seed.js';
import { seedDemoUsers } from './seeds/users.seed.js';

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is not set');
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });
  try {
    await seedAdmins(prisma);
    if (process.env.NODE_ENV !== 'production') await seedDemoUsers(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
