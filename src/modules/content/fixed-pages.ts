import type { ContentPage } from '../../generated/prisma/client.js';

/** The text pages the shop counts on: always there, never hidden, in the console's order. */
export const FIXED_PAGES = {
  about: 'About us',
  contact: 'Contact us',
  faq: 'Help and FAQ',
  shipping: 'Shipping and delivery',
  'returns-policy': 'Returns and exchanges',
  privacy: 'Privacy policy',
  terms: 'Terms and conditions',
} as const;
type FixedPage = keyof typeof FIXED_PAGES;
export const FIXED_SLUGS = Object.keys(FIXED_PAGES) as FixedPage[];

export const isFixed = (slug: string): slug is FixedPage =>
  Object.hasOwn(FIXED_PAGES, slug);

/** A fixed page nobody has written yet. */
export const emptyPage = (slug: FixedPage): ContentPage => ({
  id: slug,
  slug,
  title: FIXED_PAGES[slug],
  description: '',
  blocks: [],
  faq: null,
  hidden: false,
  version: 1,
  updatedAt: new Date(0),
  deletedAt: null,
  deletedBy: null,
});
