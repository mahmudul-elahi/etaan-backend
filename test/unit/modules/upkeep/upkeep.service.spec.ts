import { DAY } from '@src/core/time/dhaka-day.js';
import { UpkeepService } from '@src/modules/upkeep/upkeep.service.js';

describe('UpkeepService', () => {
  it('deletes only uploads nobody confirmed for 7 days', async () => {
    const entry = (key: string, days: number) => ({
      key,
      lastModified: new Date(Date.now() - days * DAY),
    });
    const disk = {
      list: vi.fn().mockResolvedValue({
        entries: [entry('pending/new.webp', 6), entry('pending/old.webp', 8)],
      }),
      delete: vi.fn(),
    };
    const none = {} as never;
    // No database: a confirmed photo is a row there, and this must not look for any.
    const upkeep = new UpkeepService(
      none,
      none,
      none,
      none,
      none,
      none,
      none,
      none,
      disk as never,
      none,
    );
    await upkeep.removeUnconfirmedUploads();
    expect(disk.list).toHaveBeenCalledWith({ prefix: 'pending/' });
    expect(disk.delete.mock.calls).toEqual([[['pending/old.webp']]]);
  });
});
