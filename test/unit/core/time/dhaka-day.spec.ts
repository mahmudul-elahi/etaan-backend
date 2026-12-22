import {
  addDays,
  daysBetween,
  dhakaDay,
  startOfDhakaDay,
} from '@src/core/time/dhaka-day.js';

describe('Bangladesh days', () => {
  it('begin at 18:00 UTC the evening before', () => {
    expect(dhakaDay(new Date('2026-12-21T17:59:59Z'))).toBe('2026-12-21');
    expect(dhakaDay(new Date('2026-12-21T18:00:00Z'))).toBe('2026-12-22');
    expect(startOfDhakaDay('2026-12-22')).toEqual(
      new Date('2026-12-21T18:00:00Z'),
    );
  });

  it('count across months and leap years', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(daysBetween('2026-12-22', '2026-12-22')).toBe(1);
    expect(daysBetween('2026-12-01', '2026-12-30')).toBe(30);
  });
});
