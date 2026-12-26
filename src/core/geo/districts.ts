/**
 * The 8 divisions of Bangladesh and their 64 districts, by the codes the storefront uses
 * (its src/constants/geo).
 */
export const DISTRICTS_BY_DIVISION = {
  barishal: [
    'barguna',
    'barishal',
    'bhola',
    'jhalokathi',
    'patuakhali',
    'pirojpur',
  ],
  chattogram: [
    'bandarban',
    'brahmanbaria',
    'chandpur',
    'chattogram',
    'coxs-bazar',
    'cumilla',
    'feni',
    'khagrachhari',
    'lakshmipur',
    'noakhali',
    'rangamati',
  ],
  dhaka: [
    'dhaka',
    'faridpur',
    'gazipur',
    'gopalganj',
    'kishoreganj',
    'madaripur',
    'manikganj',
    'munshiganj',
    'narayanganj',
    'narsingdi',
    'rajbari',
    'shariatpur',
    'tangail',
  ],
  khulna: [
    'bagerhat',
    'chuadanga',
    'jashore',
    'jhenaidah',
    'khulna',
    'kushtia',
    'magura',
    'meherpur',
    'narail',
    'satkhira',
  ],
  mymensingh: ['jamalpur', 'mymensingh', 'netrokona', 'sherpur'],
  rajshahi: [
    'bogura',
    'chapai-nawabganj',
    'joypurhat',
    'naogaon',
    'natore',
    'pabna',
    'rajshahi',
    'sirajganj',
  ],
  rangpur: [
    'dinajpur',
    'gaibandha',
    'kurigram',
    'lalmonirhat',
    'nilphamari',
    'panchagarh',
    'rangpur',
    'thakurgaon',
  ],
  sylhet: ['habiganj', 'moulvibazar', 'sunamganj', 'sylhet'],
} as const;

export type Division = keyof typeof DISTRICTS_BY_DIVISION;

export const DIVISIONS = Object.keys(DISTRICTS_BY_DIVISION) as Division[];

export const isDistrictOf = (district: string, division: Division) =>
  (DISTRICTS_BY_DIVISION[division] as readonly string[]).includes(district);

/** Codes whose name isn't just their words with capitals. */
const NAMES: Record<string, string> = { 'coxs-bazar': "Cox's Bazar" };

/** "chapai-nawabganj" → "Chapai Nawabganj", as the storefront writes it. */
export const districtName = (code: string) =>
  NAMES[code] ??
  code
    .split('-')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');

export const ALL_DISTRICTS: string[] = Object.values(
  DISTRICTS_BY_DIVISION,
).flat();
