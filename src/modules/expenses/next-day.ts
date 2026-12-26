const monthOf = (day: string) => day.slice(0, 7);

const inMonth = (month: string, day: number) =>
  `${month}-${String(day).padStart(2, '0')}`;

function nextMonth(month: string): string {
  const [year = 0, number = 0] = month.split('-').map(Number);
  return number === 12
    ? `${year + 1}-01`
    : `${year}-${String(number + 1).padStart(2, '0')}`;
}

/**
 * The next time an expense of every month is due: today at the earliest, and never twice in a
 * month, even when its day was moved.
 */
export function nextOccurrence(
  day: number,
  today: string,
  lastOn: string | null,
): string {
  const thisMonth = inMonth(monthOf(today), day);
  const next =
    thisMonth >= today ? thisMonth : inMonth(nextMonth(monthOf(today)), day);
  return lastOn !== null && monthOf(next) <= monthOf(lastOn)
    ? inMonth(nextMonth(monthOf(lastOn)), day)
    : next;
}
