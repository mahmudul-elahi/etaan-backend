import { describe, expect, it, vi } from 'vitest';
import { StaffLoginService } from '@src/modules/staff/staff-login.service.js';

const member = { id: 'stf_1', passwordHash: 'hash', disabledAt: null };

/** The service with one staff member, whose password is "right" and code "123456". */
function setup(twoStep: boolean) {
  const kept = new Map<string, string>();
  const redis = {
    increment: vi.fn().mockResolvedValue(1),
    set: async (key: string, value: string) => void kept.set(key, value),
    get: async (key: string) => kept.get(key) ?? null,
    del: async (...keys: string[]) => keys.forEach((key) => kept.delete(key)),
    consume: async (key: string) => {
      const value = kept.get(key) ?? null;
      kept.delete(key);
      return value;
    },
  };
  const verifyTotp = vi.fn(
    async (_id: string, code: string) => code === '123456',
  );
  const service = new StaffLoginService(
    { staff: { findUnique: async () => member } } as never,
    redis as never,
    {
      verify: async (password: string) => password === 'right',
      needsRehash: () => false,
    } as never,
    { verifyTotp } as never,
    {
      get: (key: string) => (key === 'STAFF_TWO_STEP' ? twoStep : undefined),
    } as never,
  );
  const signIn = (password = 'right') =>
    service.checkPassword({ email: 'a@etaan.test', password }, null);
  return { service, signIn, verifyTotp };
}

describe('StaffLoginService', () => {
  it('asks for the code with STAFF_TWO_STEP on', async () => {
    const { service, signIn } = setup(true);
    const { challengeId, codeRequired } = await signIn();
    expect(codeRequired).toBe(true);
    await expect(service.checkCode(challengeId)).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    await expect(
      service.checkCode(challengeId, '000000'),
    ).rejects.toMatchObject({ code: 'CODE_WRONG' });
    await expect(service.checkCode(challengeId, '123456')).resolves.toBe(
      member,
    );
  });

  it('takes any code, or none, with STAFF_TWO_STEP off', async () => {
    const { service, signIn, verifyTotp } = setup(false);
    const first = await signIn();
    expect(first.codeRequired).toBe(false);
    await expect(service.checkCode(first.challengeId)).resolves.toBe(member);
    // Used up, like any other sign-in.
    await expect(service.checkCode(first.challengeId)).rejects.toMatchObject({
      code: 'CHALLENGE_EXPIRED',
    });
    await expect(
      service.checkCode((await signIn()).challengeId, '000000'),
    ).resolves.toBe(member);
    expect(verifyTotp).not.toHaveBeenCalled();
  });

  it('still needs the right password and a real sign-in with STAFF_TWO_STEP off', async () => {
    const { service, signIn } = setup(false);
    await expect(signIn('wrong')).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
    });
    await expect(service.checkCode('made-up-challenge')).rejects.toMatchObject({
      code: 'CHALLENGE_EXPIRED',
    });
  });
});
