import { nextOccurrence } from '@src/modules/expenses/next-day.js';

describe('nextOccurrence', () => {
  it('is today at the earliest', () => {
    expect(nextOccurrence(26, '2026-12-26', null)).toBe('2026-12-26');
    expect(nextOccurrence(28, '2026-12-26', null)).toBe('2026-12-28');
    expect(nextOccurrence(5, '2026-12-26', null)).toBe('2027-01-05');
  });

  it('is never twice in a month, also when the day moves', () => {
    expect(nextOccurrence(5, '2026-12-05', '2026-12-05')).toBe('2027-01-05');
    expect(nextOccurrence(20, '2026-12-10', '2026-12-05')).toBe('2027-01-20');
  });

  it('catches up month by month after a stop', () => {
    expect(nextOccurrence(5, '2026-10-05', '2026-10-05')).toBe('2026-11-05');
  });
});
