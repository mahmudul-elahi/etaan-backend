// The log is read by people: "৳1,790" and "Dec 28, 2026, 7:56 PM", not 179000 and an ISO time.
// Written that way when it is read, so entries from before are fine too.

/** Fields whose saved value is an amount in poisha. Counts are never in here. */
const MONEY = new Set([
  'price',
  'compareAtPrice',
  'amount',
  'discount',
  'total',
  'reversed',
  'expected',
  'received',
  'maxDiscount',
  'minSpend',
  'freeShippingThreshold',
  'codMaxAmount',
  'feeInside',
  'feeOutside',
]);
/** The fee of a delivery zone: "inside-dhaka fee". */
const FEE = / fee$/;
const POISHA = /^-?\d+$/;
const MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

const day = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'medium',
  timeZone: 'Asia/Dhaka',
});
const clock = new Intl.DateTimeFormat('en-US', {
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'Asia/Dhaka',
});

/** "৳1,790", also "-৳100" and "৳99.50". */
export function takaText(poisha: number): string {
  const taka = Math.abs(poisha) / 100;
  const text = taka.toLocaleString('en-US', {
    minimumFractionDigits: Number.isInteger(taka) ? 0 : 2,
  });
  return `${poisha < 0 ? '-' : ''}৳${text}`;
}

/** "Dec 28, 2026, 7:56 PM", in Bangladesh. */
const momentText = (iso: string) => {
  const at = new Date(iso);
  // Some versions of Node put a narrow space before AM and PM.
  return `${day.format(at)}, ${clock.format(at)}`.replace(/\s/g, ' ');
};

/** A value of the log as staff read it. */
export function readable(field: string, value: string | null): string | null {
  if (value === null) return null;
  if (value === 'true') return 'yes';
  if (value === 'false') return 'no';
  if (MOMENT.test(value)) return momentText(value);
  if ((MONEY.has(field) || FEE.test(field)) && POISHA.test(value))
    return takaText(Number(value));
  return value;
}
