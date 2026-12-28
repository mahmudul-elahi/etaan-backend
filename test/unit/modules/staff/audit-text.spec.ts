import { changedFields } from '@src/modules/staff/audit.service.js';
import { readable, takaText } from '@src/modules/staff/audit-text.js';

describe('values in the activity log', () => {
  it('show amounts in taka', () => {
    expect(readable('price', '196900')).toBe('৳1,969');
    expect(readable('inside-dhaka fee', '6000')).toBe('৳60');
    expect(readable('feeOutside', '13000')).toBe('৳130');
    expect(readable('discount', '0')).toBe('৳0');
    expect(takaText(9950)).toBe('৳99.50');
    expect(takaText(-10000)).toBe('-৳100');
  });

  it('show times in Bangladesh time', () => {
    expect(readable('endsAt', '2027-01-26T13:56:00.444Z')).toBe(
      'Jan 26, 2027, 7:56 PM',
    );
    expect(readable('publishAt', '2026-12-31T18:00:00.000Z')).toBe(
      'Jan 1, 2027, 12:00 AM',
    );
  });

  it('say yes and no', () => {
    expect(readable('active', 'true')).toBe('yes');
    expect(readable('excludeSaleItems', 'false')).toBe('no');
  });

  it('leave counts, days, names and what is readable already', () => {
    expect(readable('stock navy / XL', '25')).toBe('25');
    expect(readable('pieces', '5')).toBe('5');
    expect(readable('day', '2026-12-28')).toBe('2026-12-28');
    expect(readable('bin', '1234567890123')).toBe('1234567890123');
    expect(readable('price', '৳1,969')).toBe('৳1,969');
    expect(readable('price', null)).toBeNull();
  });

  it('say that a long text changed, also far down in it', () => {
    const start = 'a'.repeat(300);
    const changes = changedFields(
      ['description', 'name'],
      { description: `${start}b`, name: 'Shirt' },
      { description: `${start}c`, name: 'Shirt' },
    );
    expect(changes.map(({ field }) => field)).toEqual(['description']);
    expect(changes[0]?.after).toBe(`${'a'.repeat(199)}…`);
  });
});
