import { z } from 'zod';
import type { Catalog } from '../catalog/catalog.types.js';

// Where texts, banners and menus may lead.

/** A page of our own shop: "/c/men". Never "//elsewhere.com". */
export const shopPath = z
  .string()
  .max(300)
  .regex(/^\/(?![/\\])[^\s\\<>"]*$/);

const OUTSIDE = [
  /^https:\/\/[^\s\\<>"]+$/,
  /^mailto:[^\s@<>"]+@[^\s@<>"]+$/,
  /^tel:\+?[0-9-]{3,20}$/,
];

/** The only links a text may have; `javascript:` and `data:` above all aren't among them. */
export const textHref = shopPath.or(
  z
    .string()
    .max(500)
    .refine(
      (href) =>
        OUTSIDE.some((allowed) => allowed.test(href)) && URL.canParse(href),
    ),
);

/** Addresses the shop itself uses: no page of staff can have one. */
export const RESERVED_SLUGS = [
  'account',
  'admin',
  'api',
  'c',
  'cart',
  'checkout',
  'collections',
  'demo',
  'dev',
  'favicon',
  'forbidden',
  'home',
  'icon',
  'login',
  'logout',
  'media',
  'mock',
  'not-found',
  'order',
  'orders',
  'p',
  'page-not-found',
  'register',
  'robots',
  'sale',
  'search',
  'sitemap',
  'size-guide',
  'static',
  'track',
];

/** Pages of the shop that are neither a category, a product nor a text. */
const SHOP_PAGES = [
  '/',
  '/account',
  '/account/orders',
  '/cart',
  '/checkout',
  '/login',
  '/search',
  '/size-guide',
  '/track',
];

/** Whether a menu link leads somewhere: an old address does, it redirects. */
export function linkExists(
  catalog: Catalog,
  pageSlugs: string[],
  href: string,
): boolean {
  const path = href.replace(/[?#].*$/, '').replace(/(?<=.)\/+$/, '');
  if (SHOP_PAGES.includes(path)) return true;
  if (path.startsWith('/c/')) {
    const wanted = path.slice(3);
    return catalog.categories.some(
      (category) =>
        category.path === wanted || category.formerPaths.includes(wanted),
    );
  }
  if (path.startsWith('/p/')) {
    const wanted = path.slice(3);
    return catalog.active.some(
      ({ slug, formerSlugs }) =>
        slug === wanted || formerSlugs.includes(wanted),
    );
  }
  if (path.startsWith('/collections/')) {
    const wanted = path.slice('/collections/'.length);
    return catalog.collections.some(
      ({ id, active }) => active && id === wanted,
    );
  }
  return pageSlugs.includes(path.slice(1));
}
