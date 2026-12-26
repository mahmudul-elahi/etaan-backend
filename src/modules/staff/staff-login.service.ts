import { createHash, randomBytes } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { Injectable, Logger } from '@nestjs/common';
import { MfaService, PasswordHasher } from '@nestjs/authentication';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../core/config/env.validation.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { rateLimited, StoreError } from '../../core/store-api/store-error.js';
import type { Staff } from '../../generated/prisma/client.js';
import type { StaffLogin } from './staff.schemas.js';

const MINUTE = 60_000;
const CHALLENGE_TTL = 5 * MINUTE;
const MAX_CODE_TRIES = 5;

/** Failed sign-ins are counted for this long. */
const FAILURE_WINDOW = 15 * MINUTE;
/** Seconds the answer waits after 0, 1, 2 … failures from one address. */
const DELAYS = [0, 0, 1, 2, 4, 8];
/** Failures on one account from anywhere: addresses can be made up, so there is an end to it. */
const MAX_ACCOUNT_FAILURES = 50;

const digest = (text: string) =>
  createHash('sha256').update(text).digest('hex');

/**
 * The two steps of a staff sign-in: password, then a code from the authenticator app. With
 * STAFF_TWO_STEP off the second step takes any code, or none.
 */
@Injectable()
export class StaffLoginService {
  private readonly devCode: string | undefined;
  private readonly twoStep: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly passwords: PasswordHasher,
    private readonly mfa: MfaService,
    config: ConfigService<Env, true>,
  ) {
    this.devCode = config.get('STAFF_DEV_CODE', { infer: true });
    this.twoStep = config.get('STAFF_TWO_STEP', { infer: true });
    if (!this.twoStep)
      new Logger(StaffLoginService.name).warn(
        'STAFF_TWO_STEP is off: a password alone opens the staff console',
      );
  }

  /** A wrong email and a wrong password get the same answer, after the same work. */
  async checkPassword({ email, password }: StaffLogin, ip: string | null) {
    const byAddress = `store:staff-fails:${digest(`${email}|${ip ?? ''}`)}`;
    const byAccount = `store:staff-fails:${digest(email)}`;
    // Counted before the check, so attempts sent all at once wait as well.
    const attempts = await this.redis.increment(byAddress, FAILURE_WINDOW);
    const onAccount = await this.redis.increment(byAccount, FAILURE_WINDOW);
    if (onAccount > MAX_ACCOUNT_FAILURES)
      throw rateLimited(FAILURE_WINDOW / 1000);
    await wait((DELAYS[Math.min(attempts, DELAYS.length) - 1] ?? 0) * 1000);

    const staff = await this.prisma.staff.findUnique({ where: { email } });
    // Unknown email: verify() checks against a dummy hash, so it takes as long.
    const matches = await this.passwords.verify(
      password,
      staff?.passwordHash ?? undefined,
    );
    if (!staff?.passwordHash || !matches || staff.disabledAt)
      throw new StoreError(
        401,
        'INVALID_CREDENTIALS',
        'Email or password is not correct.',
      );
    await this.redis.del(byAddress, byAccount);
    if (this.passwords.needsRehash(staff.passwordHash))
      await this.prisma.staff.update({
        where: { id: staff.id },
        data: { passwordHash: await this.passwords.hash(password) },
      });

    const challengeId = randomBytes(32).toString('base64url');
    await this.redis.set(challengeKey(challengeId), staff.id, CHALLENGE_TTL);
    return {
      challengeId,
      expiresAt: Date.now() + CHALLENGE_TTL,
      codeRequired: this.twoStep,
      ...(await this.enrollment(staff)),
    };
  }

  /**
   * After an invitation or a reset there is no authenticator app yet: the answer to the password
   * then holds the key for one, and the first right code turns it on. Only for a day, and only
   * while there is none: a stolen password alone never replaces an app.
   */
  private async enrollment(staff: Staff) {
    if (!this.twoStep || !(await this.isEnrolling(staff))) return {};
    const { secret, uri } = await this.mfa.enroll(staff.id, staff.email);
    return { enroll: { key: secret, uri } };
  }

  private async isEnrolling({ id, enrollUntil }: Staff): Promise<boolean> {
    if (!enrollUntil || enrollUntil <= new Date()) return false;
    return !(await this.mfa.isEnrolled(id));
  }

  /** The staff member, once the code is right. The challenge is then used up. */
  async checkCode(challengeId: string, code?: string): Promise<Staff> {
    if (this.twoStep && !code)
      throw new StoreError(422, 'VALIDATION_FAILED', 'Invalid request.', {
        fieldErrors: { code: ['INVALID_TYPE'] },
      });
    const key = challengeKey(challengeId);
    const staffId = await this.redis.get(key);
    const staff = staffId
      ? await this.prisma.staff.findUnique({ where: { id: staffId } })
      : null;
    if (!staff || staff.disabledAt) throw challengeExpired();

    // Counted first, so parallel guesses can't get more than their five. Wrong codes over all of
    // a member's sign-ins are MfaService's to count (staffMfaOptions).
    const tries = await this.redis.increment(`${key}:tries`, CHALLENGE_TTL);
    if (tries <= MAX_CODE_TRIES && (await this.codeMatches(staff, code))) {
      // Two right codes at once: one of them signs in.
      if ((await this.redis.consume(key)) === null) throw challengeExpired();
      return staff;
    }
    if (tries >= MAX_CODE_TRIES) {
      await this.redis.del(key);
      throw new StoreError(401, 'CODE_TOO_MANY', 'Too many wrong codes.');
    }
    throw new StoreError(401, 'CODE_WRONG', 'Wrong code.');
  }

  /**
   * MfaService accepts a code once (whoever watched it being typed can't use it again), only from
   * a confirmed authenticator, and refuses every code after too many wrong ones.
   */
  private async codeMatches(staff: Staff, code = ''): Promise<boolean> {
    if (!this.twoStep) return true;
    if (this.devCode && code === this.devCode) return true;
    if (await this.isEnrolling(staff)) return this.mfa.confirm(staff.id, code);
    return this.mfa.verifyTotp(staff.id, code);
  }
}

const challengeKey = (id: string) => `store:staff-challenge:${digest(id)}`;

export const challengeExpired = () =>
  new StoreError(401, 'CHALLENGE_EXPIRED', 'Sign in again.');
