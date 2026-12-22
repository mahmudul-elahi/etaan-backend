import {
  safeReturnTo,
  safeStaffReturnTo,
  staffLoginUrl,
} from '@src/core/store-api/return-to.js';

describe('Where a sign-in leads back to', () => {
  it.each(['/account', '/p/oxford-shirt?size=M#photos', '/'])(
    '%s of the shop',
    (path) => expect(safeReturnTo(path)).toBe(path),
  );

  it.each([
    'https://evil.test',
    '//evil.test',
    '/\\evil.test',
    '/\t/evil.test',
    'account',
    ['/account'],
    undefined,
  ])('never %s', (value) => expect(safeReturnTo(value)).toBe('/'));

  it('staff only go to pages of the console', () => {
    expect(safeStaffReturnTo('/admin/orders?page=2')).toBe(
      '/admin/orders?page=2',
    );
    for (const path of ['/', '/administrator', '/admin/api/products/export'])
      expect(safeStaffReturnTo(path)).toBe('/admin');
    expect(staffLoginUrl('/admin')).toBe('/admin/login');
  });
});
