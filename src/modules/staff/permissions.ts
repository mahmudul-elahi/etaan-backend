import type { StaffRole } from '../../generated/prisma/enums.js';

/**
 * What each staff role may do. A permission is "<area>.<action>"; the storefront's console hides
 * what a member can't use, and this API checks again on every request.
 */
const AREAS = [
  'overview',
  'products',
  'categories',
  'inventory',
  'orders',
  'returns',
  'customers',
  'promotions',
  'content',
  'media',
  'newsletter',
  'settings',
  'staff',
  'audit',
  'reports',
  'seo',
  'analytics',
] as const;

const ACTIONS = {
  V: 'view',
  C: 'create',
  E: 'edit',
  D: 'delete',
  X: 'export',
  A: 'approve',
} as const;

type Area = (typeof AREAS)[number];
type Action = (typeof ACTIONS)[keyof typeof ACTIONS];

/** Rights that aren't one of the usual actions, and who has them beside the owner. */
const EXTRAS = {
  /** Write notes on an order, also without the right to change it. */
  'orders.notes': ['admin', 'orderManager', 'support'],
  /** Say that the courier paid. */
  'orders.settle': ['admin'],
  /** Call off an order that is already confirmed. */
  'orders.cancel': ['admin'],
} as const satisfies Record<string, StaffRole[]>;
type Extra = keyof typeof EXTRAS;

export type Permission = `${Area}.${Action}` | Extra;

/** Letters of ACTIONS per area; an area that isn't listed is closed to the role. */
const MATRIX: Record<
  Exclude<StaffRole, 'owner'>,
  Partial<Record<Area, string>>
> = {
  admin: {
    overview: 'V',
    products: 'VCEDX',
    categories: 'VCED',
    inventory: 'VEX',
    orders: 'VEXA',
    returns: 'VEA',
    customers: 'VE',
    promotions: 'VCEDA',
    content: 'VCED',
    media: 'VCED',
    newsletter: 'V',
    settings: 'VE',
    audit: 'V',
    reports: 'VX',
    seo: 'VCEDX',
    analytics: 'VX',
  },
  catalogManager: {
    overview: 'V',
    products: 'VCEDX',
    categories: 'VCED',
    inventory: 'VE',
    orders: 'V',
    promotions: 'V',
    content: 'V',
    media: 'VCED',
    reports: 'V',
    seo: 'VE',
    analytics: 'V',
  },
  orderManager: {
    overview: 'V',
    products: 'V',
    inventory: 'VE',
    orders: 'VEA',
    returns: 'VEA',
    customers: 'V',
    reports: 'VX',
    analytics: 'V',
  },
  support: {
    overview: 'V',
    products: 'V',
    inventory: 'V',
    orders: 'V',
    returns: 'VE',
    customers: 'VE',
  },
  contentEditor: {
    overview: 'V',
    products: 'V',
    categories: 'VE',
    content: 'VCED',
    media: 'VCED',
    newsletter: 'V',
    seo: 'VCED',
    analytics: 'V',
  },
  viewer: {
    overview: 'V',
    products: 'V',
    categories: 'V',
    inventory: 'V',
    orders: 'V',
    returns: 'V',
    promotions: 'V',
    content: 'V',
    media: 'V',
    reports: 'V',
    seo: 'V',
    analytics: 'V',
  },
};

/** The owner may do everything. */
export function permissionsOf(role: StaffRole): Permission[] {
  const codes = AREAS.flatMap((area) => {
    const letters = role === 'owner' ? 'VCEDXA' : (MATRIX[role][area] ?? '');
    return Object.entries(ACTIONS)
      .filter(([letter]) => letters.includes(letter))
      .map(([, action]) => `${area}.${action}` as const);
  });
  const extras = (Object.keys(EXTRAS) as Extra[]).filter(
    (code) =>
      role === 'owner' || (EXTRAS[code] as readonly string[]).includes(role),
  );
  return [...codes, ...extras];
}
