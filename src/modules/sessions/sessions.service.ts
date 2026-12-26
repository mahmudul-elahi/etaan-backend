import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../core/config/env.validation.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import {
  StoreError,
  unauthenticated,
} from '../../core/store-api/store-error.js';
import type { AuthSession, AuthToken } from '../../generated/prisma/client.js';
import {
  newTokenPair,
  nextTokenPair,
  tokenHash,
  type SessionTokens,
  type TokenPair,
} from './token-pair.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const ACCESS_TTL = 15 * MINUTE;
const REFRESH_TTL = 30 * DAY;
/** However often it is refreshed, then the person signs in again. */
const MAX_AGE = { customer: 90 * DAY, staff: 8 * 60 * MINUTE };
/** A refresh token used a moment ago is two browser tabs, not a thief. */
const REUSE_GRACE = 10_000;

export type SessionKind = keyof typeof MAX_AGE;

const kindOf = (session: AuthSession): SessionKind =>
  session.staffId ? 'staff' : 'customer';

/**
 * Sign-ins of the storefront: a 15-minute access token and a refresh token that works once.
 * A refresh token used a second time means it was copied, and ends the whole sign-in.
 * Customers and staff share the mechanism; a token of one is worthless to the other.
 */
@Injectable()
export class SessionsService {
  private readonly secret: string;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService<Env, true>,
  ) {
    this.secret = config.get('JWT_SECRET', { infer: true });
  }

  startCustomer(userId: string, remember: boolean) {
    return this.start('customer', { userId, remember });
  }

  /** Staff cookies end with the browser, so `remember` is always false. */
  startStaff(staffId: string, device: string) {
    return this.start('staff', { staffId, device, remember: false });
  }

  private async start(
    kind: SessionKind,
    owner: {
      userId?: string;
      staffId?: string;
      device?: string;
      remember: boolean;
    },
  ): Promise<SessionTokens> {
    const now = Date.now();
    // Sign-ins that ended by themselves are of no use to anyone.
    await this.prisma.authSession.deleteMany({
      where: { endsAt: { lt: new Date(now) } },
    });
    const pair = newTokenPair();
    const endsAt = new Date(now + MAX_AGE[kind]);
    const times = expiry(now, endsAt);
    await this.prisma.authSession.create({
      data: { ...owner, endsAt, tokens: { create: tokenRow(pair, times) } },
    });
    return toTokens(pair, times, owner.remember);
  }

  /** Swaps a refresh token for the next pair. Any reason it can't is the same 401. */
  async refresh(
    kind: SessionKind,
    refreshToken: string,
  ): Promise<SessionTokens> {
    const tokens = await this.prisma.$transaction(async (tx) => {
      // Locked, so that of two refreshes at once the second one sees the first.
      await tx.$queryRaw`SELECT 1 FROM "AuthToken" WHERE "refreshHash" = ${tokenHash(refreshToken)} FOR UPDATE`;
      const token = await tx.authToken.findUnique({
        where: { refreshHash: tokenHash(refreshToken) },
        include: { session: true },
      });
      const now = Date.now();
      if (!token || kindOf(token.session) !== kind) return null;
      const { session } = token;
      const pair = nextTokenPair(this.secret, refreshToken);

      if (token.usedAt) {
        const next = await tx.authToken.findUnique({
          where: { refreshHash: tokenHash(pair.refreshToken) },
        });
        if (next && now - token.usedAt.getTime() <= REUSE_GRACE)
          return toTokens(pair, next, session.remember);
        await tx.authSession.delete({ where: { id: session.id } });
        return null;
      }
      if (token.refreshExpiresAt.getTime() <= now) return null;

      const times = expiry(now, session.endsAt);
      await tx.authToken.update({
        where: { refreshHash: token.refreshHash },
        data: { usedAt: new Date(now) },
      });
      await tx.authToken.create({
        data: { ...tokenRow(pair, times), sessionId: session.id },
      });
      // About every 15 minutes: exact enough to tell which sign-ins are in use.
      await tx.authSession.update({
        where: { id: session.id },
        data: { lastSeenAt: new Date(now) },
      });
      return toTokens(pair, times, session.remember);
    });
    if (!tokens) throw unauthenticated('Session ended.');
    return tokens;
  }

  /** Ends the sign-in this refresh token belongs to, and returns whose it was. */
  async end(kind: SessionKind, refreshToken: string) {
    const token = await this.prisma.authToken.findUnique({
      where: { refreshHash: tokenHash(refreshToken) },
      include: { session: true },
    });
    if (!token || kindOf(token.session) !== kind) return null;
    // deleteMany: signing out twice at once is not an error.
    const { count } = await this.prisma.authSession.deleteMany({
      where: { id: token.sessionId },
    });
    return count > 0 ? token.session : null;
  }

  /** The sign-in behind `Authorization: Bearer …`. TOKEN_EXPIRED tells the storefront to refresh. */
  async authenticate(kind: SessionKind, authorization: string | undefined) {
    const accessToken = /^Bearer (\S+)$/.exec(authorization ?? '')?.[1];
    if (!accessToken) throw unauthenticated();
    const token = await this.prisma.authToken.findUnique({
      where: { accessHash: tokenHash(accessToken) },
      include: { session: { include: { user: true, staff: true } } },
    });
    if (!token || kindOf(token.session) !== kind) throw unauthenticated();
    if (token.accessExpiresAt.getTime() <= Date.now())
      throw new StoreError(401, 'TOKEN_EXPIRED', 'Session expired.');
    return { ...token.session, expiresAt: token.accessExpiresAt };
  }
}

type Expiry = Pick<AuthToken, 'accessExpiresAt' | 'refreshExpiresAt'>;

/** When a pair made now stops working: never later than its sign-in. */
const expiry = (now: number, endsAt: Date): Expiry => ({
  accessExpiresAt: new Date(Math.min(now + ACCESS_TTL, endsAt.getTime())),
  refreshExpiresAt: new Date(Math.min(now + REFRESH_TTL, endsAt.getTime())),
});

const tokenRow = (pair: TokenPair, times: Expiry) => ({
  accessHash: tokenHash(pair.accessToken),
  refreshHash: tokenHash(pair.refreshToken),
  accessExpiresAt: times.accessExpiresAt,
  refreshExpiresAt: times.refreshExpiresAt,
});

const toTokens = (
  pair: TokenPair,
  times: Expiry,
  remember: boolean,
): SessionTokens => ({
  ...pair,
  accessExpiresAt: times.accessExpiresAt.getTime(),
  refreshExpiresAt: times.refreshExpiresAt.getTime(),
  remember,
});
