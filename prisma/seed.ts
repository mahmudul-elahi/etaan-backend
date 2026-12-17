/**
 * Development seed: the admin(s) from ADMIN_IDENTIFIERS and 10 regular users.
 * Safe to run repeatedly: existing rows are kept, missing ones are created.
 *
 *   npm run db:seed
 */
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  parseIdentifier,
  type Identifier,
} from '../src/core/identifier/identifier.js';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { Role } from '../src/generated/prisma/enums.js';

const USER_COUNT = 10;

const byIdentifier = (identifier: Identifier) =>
  identifier.type === 'email'
    ? { email: identifier.value }
    : { phone: identifier.value };

async function main() {
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
  });
  try {
    const admins = (process.env.ADMIN_IDENTIFIERS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((entry) => {
        const identifier = parseIdentifier(entry);
        if (!identifier)
          throw new Error(`Invalid ADMIN_IDENTIFIERS entry "${entry}"`);
        return identifier;
      });
    if (admins.length === 0)
      throw new Error(
        'Set ADMIN_IDENTIFIERS in .env to the admin email or phone',
      );

    for (const identifier of admins) {
      const where = byIdentifier(identifier);
      await prisma.user.upsert({
        where,
        update: { role: Role.ADMIN },
        create: { ...where, role: Role.ADMIN },
      });
      console.log(`admin  ${identifier.value}`);
    }

    // `.test` is a reserved domain, so these addresses can never reach a real inbox.
    // In development, email sign-in codes are printed to the app log.
    for (let i = 1; i <= USER_COUNT; i++) {
      const email = `user${String(i).padStart(2, '0')}@etaan.test`;
      await prisma.user.upsert({
        where: { email },
        update: {},
        create: { email, role: Role.USER },
      });
      console.log(`user   ${email}`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
