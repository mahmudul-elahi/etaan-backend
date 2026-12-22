import { addDays } from '@src/core/time/dhaka-day.js';
import {
  overviewPeriod,
  overviewQuerySchema,
} from '@src/modules/overview/overview-period.js';

const period = (query: object, now: string) =>
  overviewPeriod(overviewQuerySchema.parse(query), new Date(now));

describe('overview period', () => {
  it('counts days as they are in Bangladesh', () => {
    // 01:00 on the 22nd in Dhaka.
    expect(period({ range: 'today' }, '2026-12-21T19:00:00Z')).toEqual({
      from: '2026-12-22',
      to: '2026-12-22',
      days: 1,
    });
    expect(period({}, '2026-12-21T12:00:00Z')).toEqual({
      from: '2026-12-15',
      to: '2026-12-21',
      days: 7,
    });
  });

  it('takes custom dates, across a leap day', () => {
    const query = { range: 'custom', from: '2028-02-28', to: '2028-03-01' };
    expect(period(query, '2026-01-01T00:00:00Z').days).toBe(3);
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
  });

  it.each([
    { range: 'custom' },
    { range: 'custom', from: '2026-02-02', to: '2026-02-01' },
    { range: 'custom', from: '1900-01-01', to: '2026-01-01' },
    { range: 'custom', from: '2026-02-30', to: '2026-03-01' },
    { range: 'year' },
  ])('refuses %o', (query) => {
    expect(overviewQuerySchema.safeParse(query).success).toBe(false);
  });
});
