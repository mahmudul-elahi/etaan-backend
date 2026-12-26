/** What long passwords are made of when someone doesn't want to think. */
const WORDS = [
  'password',
  'passw0rd',
  'p@ssword',
  'p@ssw0rd',
  'qwerty',
  'qwertyuiop',
  'asdfghjkl',
  'zxcvbnm',
  '1q2w3e4r5t',
  'letmein',
  'welcome',
  'iloveyou',
  'admin',
  'administrator',
  'login',
  'master',
  'dragon',
  'monkey',
  'football',
  'cricket',
  'bangladesh',
  'dhaka',
  'etaan',
  'staff',
  'abc',
  'test',
  'changeme',
  'secret',
];

const LINES = ['01234567890123456789', 'abcdefghijklmnopqrstuvwxyz'];
const isRun = (text: string) =>
  text.length > 3 &&
  LINES.some(
    (row) =>
      row.includes(text) || row.split('').reverse().join('').includes(text),
  );

/**
 * One of the passwords people try first: well-known words, runs ("123456789012") and one or two
 * characters over and over, with nothing else but digits and signs around them.
 */
export function isCommonPassword(password: string): boolean {
  const text = password.toLowerCase();
  if (new Set(text).size <= 3 || isRun(text)) return true;
  let rest = text;
  for (const word of WORDS.toSorted((a, b) => b.length - a.length))
    rest = rest.replaceAll(word, '');
  const digits = rest.replace(/[^\p{L}\p{N}]/gu, '');
  const isPlain = digits === '' || /^(?:19|20)\d\d$/.test(digits);
  return rest !== text && (isPlain || isRun(`0${digits}`) || digits.length < 3);
}
