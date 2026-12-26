import type { Prisma } from '../../generated/prisma/client.js';

/**
 * Takes turns until the transaction ends, with everyone who names the same thing: so a name that
 * was free when it was checked is still free when it is saved.
 */
export async function oneAtATime(
  tx: Prisma.TransactionClient,
  what: string,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`etaan:${what}`}))`;
}

/** The next number of a series without gaps: a change that is undone gives its number back. */
export async function nextNumber(
  tx: Prisma.TransactionClient,
  key: string,
): Promise<number> {
  const { last } = await tx.counter.upsert({
    where: { key },
    create: { key, last: 1 },
    update: { last: { increment: 1 } },
  });
  return last;
}
