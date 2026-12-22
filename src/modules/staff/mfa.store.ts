import { Inject, Injectable } from '@nestjs/common';
import {
  AuthenticationStorage,
  type MfaStore,
  type TotpRecord,
} from '@nestjs/authentication';
import { PrismaService } from '../../core/database/prisma.service.js';
import type { PrismaClient } from '../../generated/prisma/client.js';

/**
 * Where MfaService keeps authenticators, recovery codes and wrong codes. The writes that must not
 * race (`saveTotp`, `claimTotpStep`, `consumeRecoveryCode`, `recordMfaFailure`) are each one
 * statement; `authenticationStoreContract()` checks them in test/e2e/mfa-store.e2e-spec.ts.
 */
@Injectable()
export class PrismaMfaStore implements MfaStore {
  constructor(
    // A plain PrismaClient too, so the staff CLI can use it outside Nest.
    @Inject(PrismaService) private readonly prisma: PrismaClient,
    storage: AuthenticationStorage,
  ) {
    storage.registerSource({ mfa: this });
  }

  async getTotp(userId: string): Promise<TotpRecord | undefined> {
    const found = await this.prisma.mfaAuthenticator.findUnique({
      where: { userId },
    });
    if (!found) return undefined;
    const { secret, confirmed, pendingSecret, lastUsedStep } = found;
    return {
      secret,
      confirmed,
      ...(pendingSecret !== null && { pendingSecret }),
      ...(lastUsedStep !== null && { lastUsedStep }),
    };
  }

  async saveTotp(userId: string, record: TotpRecord | null): Promise<void> {
    if (!record) {
      await this.prisma.mfaAuthenticator.deleteMany({ where: { userId } });
      return;
    }
    const { secret, confirmed, pendingSecret, lastUsedStep } = record;
    // GREATEST skips NULLs: a record read before a claim can't lower the claimed step.
    await this.prisma.$executeRaw`
      INSERT INTO "MfaAuthenticator" ("userId", "secret", "confirmed", "pendingSecret", "lastUsedStep")
      VALUES (${userId}, ${secret}, ${confirmed}, ${pendingSecret ?? null}, ${lastUsedStep ?? null}::int)
      ON CONFLICT ("userId") DO UPDATE SET
        "secret" = EXCLUDED."secret",
        "confirmed" = EXCLUDED."confirmed",
        "pendingSecret" = EXCLUDED."pendingSecret",
        "lastUsedStep" = GREATEST("MfaAuthenticator"."lastUsedStep", EXCLUDED."lastUsedStep")`;
  }

  async claimTotpStep(userId: string, step: number): Promise<boolean> {
    const { count } = await this.prisma.mfaAuthenticator.updateMany({
      where: {
        userId,
        OR: [{ lastUsedStep: null }, { lastUsedStep: { lt: step } }],
      },
      data: { lastUsedStep: step },
    });
    return count === 1;
  }

  async saveRecoveryCodes(userId: string, hashes: string[]): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.mfaRecoveryCode.deleteMany({ where: { userId } }),
      this.prisma.mfaRecoveryCode.createMany({
        data: hashes.map((hash) => ({ userId, hash })),
      }),
    ]);
  }

  async consumeRecoveryCode(userId: string, hash: string): Promise<boolean> {
    const { count } = await this.prisma.mfaRecoveryCode.deleteMany({
      where: { userId, hash },
    });
    return count === 1;
  }

  countRecoveryCodes(userId: string): Promise<number> {
    return this.prisma.mfaRecoveryCode.count({ where: { userId } });
  }

  async recordMfaFailure(
    userId: string,
    windowMs: number,
    now: number,
  ): Promise<number> {
    await this.prisma.mfaFailure.create({
      data: { userId, at: new Date(now) },
    });
    // Older ones count for nothing any more.
    await this.prisma.mfaFailure.deleteMany({
      where: { userId, at: { lte: new Date(now - windowMs) } },
    });
    return this.countMfaFailures(userId, windowMs, now);
  }

  countMfaFailures(
    userId: string,
    windowMs: number,
    now: number,
  ): Promise<number> {
    return this.prisma.mfaFailure.count({
      where: {
        userId,
        at: { gt: new Date(now - windowMs), lte: new Date(now) },
      },
    });
  }

  async clearMfaFailures(userId: string): Promise<void> {
    await this.prisma.mfaFailure.deleteMany({ where: { userId } });
  }
}
