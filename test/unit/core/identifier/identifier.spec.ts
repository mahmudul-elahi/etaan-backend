import { parseIdentifier } from '@src/core/identifier/identifier.js';

describe('parseIdentifier', () => {
  it('lowercases emails', () => {
    expect(parseIdentifier('  Rahim@Example.COM ')).toEqual({
      type: 'email',
      value: 'rahim@example.com',
    });
  });

  it.each([
    '01712345678',
    '01712-345678',
    '1712345678',
    '8801712345678',
    '+880 1712 345678',
    '008801712345678',
  ])('reads %j as a Bangladeshi number', (input) => {
    expect(parseIdentifier(input)).toEqual({
      type: 'phone',
      value: '+8801712345678',
    });
  });

  it('keeps numbers from other countries', () => {
    expect(parseIdentifier('+44 7911 123456')).toEqual({
      type: 'phone',
      value: '+447911123456',
    });
  });

  it.each([
    '0171234567',
    '01212345678',
    '+8801712',
    '+0123',
    'not-an-email@',
    'hello',
    '',
  ])('rejects %j', (input) => {
    expect(parseIdentifier(input)).toBeNull();
  });
});
