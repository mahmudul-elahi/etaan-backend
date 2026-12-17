import { Injectable } from '@nestjs/common';
import {
  AuthenticationStorage,
  type RefreshTokenRecord,
  type RefreshTokenStore,
} from '@nestjs/authentication';
import { PrismaService } from '../../../core/database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';

/** Keeps @nestjs/authentication's refresh tokens in Postgres, so they survive restarts and work across instances. */
@Injectable()
export class PrismaRefreshTokenStore implements RefreshTokenStore {
  constructor(
    private readonly prisma: PrismaService,
    storage: AuthenticationStorage,
  ) {
    storage.registerSource({ refreshTokens: this });
  }

  async getRefreshToken(id: string): Promise<RefreshTokenRecord | undefined> {
    const row = await this.prisma.refreshToken.findUnique({ where: { id } });
    if (!row) return undefined;
    const { usedAt, claims, ...rest } = row;
    return {
      ...rest,
      ...(usedAt ? { usedAt } : {}),
      ...(claims !== null ? { claims: claims as Record<string, unknown> } : {}),
    };
  }

  async saveRefreshToken(record: RefreshTokenRecord): Promise<void> {
    await this.prisma.$transaction([
      // Keep the table bounded: families past their absolute expiry can't be refreshed anyway.
      this.prisma.refreshToken.deleteMany({
        where: { familyExpiresAt: { lte: record.createdAt } },
      }),
      this.prisma.refreshToken.create({
        data: {
          id: record.id,
          familyId: record.familyId,
          userId: record.userId,
          createdAt: record.createdAt,
          expiresAt: record.expiresAt,
          familyExpiresAt: record.familyExpiresAt,
          usedAt: record.usedAt ?? null,
          claims:
            (record.claims as Prisma.InputJsonValue | undefined) ??
            Prisma.DbNull,
        },
      }),
    ]);
  }

  async markRefreshTokenUsed(id: string, at: Date): Promise<boolean> {
    const { count } = await this.prisma.refreshToken.updateMany({
      where: { id, usedAt: null },
      data: { usedAt: at },
    });
    return count === 1;
  }

  async revokeRefreshTokenFamily(familyId: string): Promise<void> {
    await this.prisma.revokedRefreshTokenFamily.createMany({
      data: [{ familyId }],
      skipDuplicates: true,
    });
  }

  async isRefreshTokenFamilyRevoked(familyId: string): Promise<boolean> {
    return (
      (await this.prisma.revokedRefreshTokenFamily.count({
        where: { familyId },
      })) > 0
    );
  }

  async revokeUserRefreshTokens(userId: string): Promise<void> {
    const families = await this.prisma.refreshToken.findMany({
      where: { userId },
      select: { familyId: true },
      distinct: ['familyId'],
    });
    if (families.length === 0) return;
    await this.prisma.revokedRefreshTokenFamily.createMany({
      data: families,
      skipDuplicates: true,
    });
  }
}
