import { AuthenticationStorage } from '@nestjs/authentication';
import { authenticationStoreContract } from '@nestjs/authentication/testing';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@src/generated/prisma/client.js';
import { PrismaMfaStore } from '@src/modules/staff/mfa.store.js';
import 'dotenv/config';

// The package's own checks of an MfaStore, races included, on the real database.
describe('PrismaMfaStore (e2e)', () => {
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
  });
  afterAll(async () => {
    // The cases' made-up users: anything that isn't a staff member.
    const staff = await prisma.staff.findMany({ select: { id: true } });
    const others = { userId: { notIn: staff.map(({ id }) => id) } };
    await prisma.mfaAuthenticator.deleteMany({ where: others });
    await prisma.mfaRecoveryCode.deleteMany({ where: others });
    await prisma.mfaFailure.deleteMany({ where: others });
    await prisma.$disconnect();
  });

  const cases = authenticationStoreContract(
    () => ({
      mfa: new PrismaMfaStore(prisma, new AuthenticationStorage()),
    }),
    { contracts: ['mfa'], concurrent: true },
  );
  it.each(cases.map((c) => [c.name, c] as const))('%s', (_, c) => c.run());
});
