/** The roles every shop has, in the console's order. Owners add their own (RolesService). */
export const BUILT_IN_ROLES = {
  owner: 'Owner',
  admin: 'Admin',
  catalogManager: 'Catalog manager',
  orderManager: 'Order manager',
  support: 'Support',
  contentEditor: 'Content editor',
  viewer: 'Viewer',
} as const;
export type BuiltInRole = keyof typeof BUILT_IN_ROLES;
export const BUILT_IN_ROLE_IDS = Object.keys(BUILT_IN_ROLES) as BuiltInRole[];

export const isBuiltIn = (role: string): role is BuiltInRole =>
  Object.hasOwn(BUILT_IN_ROLES, role);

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
  'billing',
  'couriers',
  'purchases',
  'expenses',
  'bin',
  'tasks',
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
  /** Take more than 10% off an order. */
  'orders.discount': ['admin'],
  /** See and set what a product costs the shop. */
  'products.cost': ['admin'],
  /** Refuse orders from a phone number. */
  'customers.block': ['admin'],
  /** Write down what couriers paid out, and take payments back. */
  'billing.settle': ['admin'],
} as const satisfies Record<string, BuiltInRole[]>;
type Extra = keyof typeof EXTRAS;

export type Permission = `${Area}.${Action}` | Extra;

/** Letters of ACTIONS per area; an area that isn't listed is closed to the role. */
const MATRIX: Record<
  Exclude<BuiltInRole, 'owner'>,
  Partial<Record<Area, string>>
> = {
  admin: {
    overview: 'V',
    products: 'VCEDXA',
    categories: 'VCED',
    inventory: 'VEX',
    orders: 'VCEXA',
    returns: 'VEA',
    customers: 'VCE',
    promotions: 'VCEDA',
    content: 'VCED',
    media: 'VCED',
    newsletter: 'V',
    settings: 'VCED',
    audit: 'V',
    reports: 'VX',
    seo: 'VCEDX',
    analytics: 'VX',
    billing: 'VCX',
    couriers: 'VCED',
    purchases: 'VCED',
    expenses: 'VCED',
    bin: 'V',
    tasks: 'VCED',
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
    bin: 'V',
    tasks: 'VCED',
  },
  orderManager: {
    overview: 'V',
    products: 'V',
    inventory: 'VE',
    orders: 'VCEA',
    returns: 'VE',
    customers: 'V',
    reports: 'VX',
    analytics: 'V',
    billing: 'VC',
    couriers: 'V',
    tasks: 'VCED',
  },
  support: {
    overview: 'V',
    products: 'V',
    inventory: 'V',
    orders: 'VC',
    returns: 'VE',
    customers: 'VCE',
    tasks: 'VCED',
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
    bin: 'V',
    tasks: 'VCED',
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
export function permissionsOf(role: BuiltInRole): Permission[] {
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

const areaOf = (code: string) => code.split('.')[0] ?? code;

const KNOWN = new Set<string>(permissionsOf('owner'));

/** What only the owner may do: no role they make can have it. */
const isOwnersOnly = (code: string) =>
  areaOf(code) === 'staff' || code === 'customers.delete';

/** Codes an own role can have. Those an update took away are left out. */
export const allowedInOwnRole = (codes: string[]) =>
  codes.filter(
    (code): code is Permission => KNOWN.has(code) && !isOwnersOnly(code),
  );

/** Whoever may do something in an area must be able to open it. */
export const canOpenItsAreas = (codes: string[]) =>
  codes.every((code) => codes.includes(`${areaOf(code)}.view`));
