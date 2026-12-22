import { Prisma } from '../../generated/prisma/client.js';

/** Whether a write failed because a value that must be unique is taken. */
export const isUniqueViolation = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === 'P2002';
