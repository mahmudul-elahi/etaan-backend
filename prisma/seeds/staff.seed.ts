import type { PrismaClient } from '../../src/generated/prisma/client.js';
import type { BuiltInRole } from '../../src/modules/staff/permissions.js';
import { PasswordHasher } from '@nestjs/authentication';

/** The storefront's demo staff, one per role. `.test` is reserved: these addresses can't exist. */
const DEMO_STAFF: { id: string; name: string; role: BuiltInRole }[] = [
  { id: 'owner', name: 'Nadia Rahman', role: 'owner' },
  { id: 'admin', name: 'Tanvir Hasan', role: 'admin' },
  { id: 'catalog', name: 'Farhana Akter', role: 'catalogManager' },
  { id: 'orders', name: 'Rakib Chowdhury', role: 'orderManager' },
  { id: 'support', name: 'Sadia Islam', role: 'support' },
  { id: 'content', name: 'Imran Kabir', role: 'contentEditor' },
  { id: 'viewer', name: 'Mitu Sultana', role: 'viewer' },
];

export const DEMO_STAFF_PASSWORD = 'Staff-demo-2026';

/**
 * Never in production: the password is public. They have no authenticator app; their second step
 * is STAFF_DEV_CODE. `npm run staff -- reset --email …` gives one a real app.
 */
export async function seedDemoStaff(prisma: PrismaClient): Promise<void> {
  for (const { id, name, role } of DEMO_STAFF) {
    const email = `${id}@staff.test`;
    const passwords = new PasswordHasher();
    const found = await prisma.staff.findUnique({ where: { email } });
    if (found) {
      // Hashes made before the switch to PasswordHasher can't be read any more.
      if (found.passwordHash && passwords.needsRehash(found.passwordHash))
        await prisma.staff.update({
          where: { email },
          data: { passwordHash: await passwords.hash(DEMO_STAFF_PASSWORD) },
        });
      continue;
    }
    await prisma.staff.create({
      data: {
        id: `stf_${id}`,
        name,
        email,
        role,
        passwordHash: await passwords.hash(DEMO_STAFF_PASSWORD),
      },
    });
    console.log(`staff  ${email}  ${role}`);
  }
}
