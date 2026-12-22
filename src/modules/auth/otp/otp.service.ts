import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import type { Identifier } from '../../../core/identifier/identifier.js';
import type { Env } from '../../../core/config/env.validation.js';
import { PrismaService } from '../../../core/database/prisma.service.js';
import { OTP_LENGTH } from './otp.constants.js';
import { OtpSender } from './otp-sender.js';

/** What a code is for: signing in, adding a contact, a cash on delivery order. It only works for that. */
export type OtpPurpose = 'login' | 'verify' | 'cod';

/** `invalidated`: no code works for this address any more, a new one has to be asked for. */
export type OtpCheck = 'ok' | 'incorrect' | 'invalidated';

@Injectable()
export class OtpService {
  private readonly secret: string;
  private readonly ttlMs: number;
  private readonly maxAttempts: number;
  private readonly resendCooldownMs: number;
  private readonly maxPerHour: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly sender: OtpSender,
    config: ConfigService<Env, true>,
  ) {
    this.secret = config.get('OTP_SECRET', { infer: true });
    this.ttlMs = config.get('OTP_TTL_SECONDS', { infer: true }) * 1000;
    this.maxAttempts = config.get('OTP_MAX_ATTEMPTS', { infer: true });
    this.resendCooldownMs =
      config.get('OTP_RESEND_COOLDOWN_SECONDS', { infer: true }) * 1000;
    this.maxPerHour = config.get('OTP_MAX_PER_HOUR', { infer: true });
  }

  /** Creates a code for the identifier, invalidates earlier ones, and sends it. */
  async send(
    identifier: Identifier,
    purpose: OtpPurpose = 'login',
  ): Promise<{ expiresIn: number }> {
    const now = new Date();
    const hourAgo = new Date(now.getTime() - 60 * 60_000);
    const recent = await this.prisma.otpCode.findMany({
      where: { identifier: identifier.value, createdAt: { gt: hourAgo } },
      select: { createdAt: true, purpose: true },
      orderBy: { createdAt: 'desc' },
    });

    // Per purpose: a guest who just confirmed their phone at checkout can sign in right after. The
    // hourly limit counts them all.
    const last = recent
      .find((code) => code.purpose === purpose)
      ?.createdAt.getTime();
    if (last !== undefined && now.getTime() - last < this.resendCooldownMs) {
      const retryAfter = Math.ceil(
        (this.resendCooldownMs - (now.getTime() - last)) / 1000,
      );
      throw new HttpException(
        {
          statusCode: 429,
          message: `Please wait ${retryAfter}s before requesting another code`,
          retryAfter,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (recent.length >= this.maxPerHour) {
      throw new HttpException(
        {
          statusCode: 429,
          message: 'Too many codes requested. Try again later.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const code = randomInt(0, 10 ** OTP_LENGTH)
      .toString()
      .padStart(OTP_LENGTH, '0');
    const [, , created] = await this.prisma.$transaction([
      // Only the newest code works.
      this.prisma.otpCode.updateMany({
        where: {
          identifier: identifier.value,
          purpose,
          consumedAt: null,
          expiresAt: { gt: now },
        },
        data: { expiresAt: now },
      }),
      // Old rows are only kept as long as the hourly limit needs them.
      this.prisma.otpCode.deleteMany({
        where: { identifier: identifier.value, createdAt: { lte: hourAgo } },
      }),
      this.prisma.otpCode.create({
        data: {
          identifier: identifier.value,
          purpose,
          codeHash: this.hash(identifier, code),
          expiresAt: new Date(now.getTime() + this.ttlMs),
        },
      }),
    ]);

    try {
      await this.sender.send(identifier, code);
    } catch (error) {
      // Not delivered: drop it, so it doesn't count toward the cooldown or the hourly limit.
      await this.prisma.otpCode.delete({ where: { id: created.id } });
      throw error;
    }
    return { expiresIn: this.ttlMs / 1000 };
  }

  /** True once per code: when it is the identifier's latest, unexpired, unused code and attempts remain. */
  async verify(identifier: Identifier, code: string): Promise<boolean> {
    return (await this.check(identifier, code)) === 'ok';
  }

  /** Like `verify`, and says whether a wrong code may be tried again. */
  async check(
    identifier: Identifier,
    code: string,
    purpose: OtpPurpose = 'login',
  ): Promise<OtpCheck> {
    const now = new Date();
    const otp = await this.prisma.otpCode.findFirst({
      where: {
        identifier: identifier.value,
        purpose,
        consumedAt: null,
        expiresAt: { gt: now },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!otp) return 'invalidated';

    // Count the attempt before comparing, in one conditional write, so parallel guesses can't exceed the limit.
    const [counted] = await this.prisma.otpCode.updateManyAndReturn({
      where: {
        id: otp.id,
        consumedAt: null,
        attempts: { lt: this.maxAttempts },
      },
      data: { attempts: { increment: 1 } },
      select: { attempts: true },
    });
    if (!counted) return 'invalidated';

    const expected = Buffer.from(otp.codeHash, 'hex');
    const actual = Buffer.from(this.hash(identifier, code), 'hex');
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual))
      return counted.attempts >= this.maxAttempts ? 'invalidated' : 'incorrect';

    // Single use: of two requests with the right code, only one consumes it.
    const consumed = await this.prisma.otpCode.updateMany({
      where: { id: otp.id, consumedAt: null },
      data: { consumedAt: now },
    });
    return consumed.count === 1 ? 'ok' : 'invalidated';
  }

  private hash(identifier: Identifier, code: string): string {
    return createHmac('sha256', this.secret)
      .update(`${identifier.value}:${code}`)
      .digest('hex');
  }
}
