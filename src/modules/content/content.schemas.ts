import { z } from 'zod';

// Storefront content and shop rules that can be stored in SiteSetting, checked when they are read:
// a row someone edited by hand must not break the shop.

const path = z.string().startsWith('/');
const image = z.object({
  src: z.string().min(1),
  alt: z.string(),
  width: z.int().positive(),
  height: z.int().positive(),
});
/** One for wide screens and one for phones, or a video in their place. */
const banner = {
  desktopImage: image.nullable(),
  mobileImage: image.nullable(),
  video: z.object({ videoId: z.string(), alt: z.string() }).nullish(),
  href: path,
};
const productQuery = z.object({
  /** Left out: the whole shop. */
  category: z.string().optional(),
  /** What staff put together. */
  collection: z.string().optional(),
  sort: z.string(),
  pageSize: z.int().min(1).max(24),
});

const placed = {
  id: z.string().optional(),
  /** Staff see it, the shop doesn't. */
  hidden: z.boolean().optional(),
};

/**
 * The parts a page is made of. A tile that only names a category gets its title and its picture
 * from the catalogue; `categories` is the short way to write a grid of those.
 */
const sectionSchema = z.discriminatedUnion('type', [
  z.object({
    ...placed,
    type: z.literal('heroBanner'),
    ...banner,
    title: z.string(),
    ctaLabel: z.string(),
  }),
  z.object({
    ...placed,
    type: z.literal('promoBanner'),
    ...banner,
  }),
  z.object({
    ...placed,
    type: z.literal('tileGrid'),
    title: z.string(),
    categories: z.array(z.string()).optional(),
    tiles: z
      .array(
        z.union([
          z.object({ category: z.string() }),
          z.object({ title: z.string(), href: path, image }),
        ]),
      )
      .optional(),
  }),
  z.object({
    ...placed,
    type: z.literal('tabbedRail'),
    title: z.string(),
    tabs: z.array(z.object({ label: z.string(), query: productQuery })),
  }),
  z.object({
    ...placed,
    type: z.literal('productRail'),
    title: z.string(),
    query: productQuery,
    viewAllHref: path,
  }),
]);

const sections = z.array(sectionSchema);

const menuItem = z.object({
  /** The link to the audience's sale. */
  saleLabel: z.string(),
  /** With links to its new products and best sellers. */
  featured: z.boolean(),
});

const messages = z.array(z.string().min(1)).max(10);

export const settingSchemas = {
  menu: z.object({ men: menuItem, women: menuItem, juniors: menuItem }),
  home: sections,
  landing: z.object({ men: sections, women: sections, juniors: sections }),
  /** The messages alone, or with where a click on them goes. */
  announcement: z.union([
    messages.transform((list) => ({ messages: list, href: undefined })),
    z.object({ messages, href: path.optional() }),
  ]),
  delivery: z.object({
    zones: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        /** Poisha. */
        fee: z.int().nonnegative(),
        etaDays: z.object({ min: z.int().positive(), max: z.int().positive() }),
      }),
    ),
    /** Poisha. */
    freeShippingThreshold: z.int().nonnegative(),
  }),
  checkout: z.object({
    /** The highest total for cash on delivery, poisha. */
    codMaxAmount: z.int().positive(),
    /** Orders in 24 hours. */
    codOrdersPerPhonePerDay: z.int().positive(),
    ordersPerAccountPerDay: z.int().positive(),
    /** How long items are held: a guest after each screen, and anyone at most. */
    guestHoldMinutes: z.int().positive(),
    maxHoldMinutes: z.int().positive(),
  }),
  /** Who the shop is: footer, contact page, invoice and packing slip. */
  store: z.object({
    name: z.string(),
    phone: z.string(),
    email: z.string(),
    address: z.string(),
    openingHours: z.string(),
    social: z.object({
      facebook: z.string(),
      instagram: z.string(),
      youtube: z.string(),
      tiktok: z.string(),
    }),
    logo: image.nullable().default(null),
    /** Of the browser's tab: PNG, square. */
    icon: image.nullable().default(null),
  }),
  invoice: z.object({
    /** The shop's VAT number: 13 digits, or empty. */
    bin: z.string(),
    /** Inside the prices; null: no VAT. */
    vatPercent: z.number().positive().max(100).nullable(),
  }),
};

export type SettingKey = keyof typeof settingSchemas;
export type Settings = {
  [K in SettingKey]: z.output<(typeof settingSchemas)[K]>;
};
export type Section = z.output<typeof sectionSchema>;

export const newsletterSchema = z.object({
  email: z
    .email()
    .max(254)
    .transform((email) => email.toLowerCase()),
});

/** The pages whose search title and description staff can set, in the console's order. */
export const SEO_PAGES = [
  'home',
  'about',
  'contact',
  'faq',
  'shipping',
  'returns-policy',
  'privacy',
  'terms',
  'size-guide',
] as const;
export type SeoPage = (typeof SEO_PAGES)[number];

/** Empty text means: use the page's own. */
export const pageSeoSchema = z.object({
  title: z.string().trim().max(60),
  description: z.string().trim().max(160),
  version: z.int().positive(),
});
export type PageSeoInput = z.output<typeof pageSeoSchema>;
