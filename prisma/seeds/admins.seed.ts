import {
  parseIdentifier,
  type Identifier,
} from '../../src/core/identifier/identifier.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { Role } from '../../src/generated/prisma/enums.js';

export const byIdentifier = (identifier: Identifier) =>
  identifier.type === 'email'
    ? { email: identifier.value }
    : { phone: identifier.value };

/** The admins named in ADMIN_IDENTIFIERS (emails or phone numbers). */
export async function seedAdmins(prisma: PrismaClient): Promise<void> {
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
}
