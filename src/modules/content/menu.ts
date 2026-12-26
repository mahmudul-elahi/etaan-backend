import { z } from 'zod';
import type { Category } from '../../generated/prisma/client.js';
import type { Catalog } from '../catalog/catalog.types.js';
import { categoryTile, childrenOf, hrefOf } from '../catalog/category-tree.js';
import { AUDIENCES, type Audience } from '../catalog/product-facts.js';
import type { Settings } from './content.schemas.js';
import { shopPath } from './links.js';

// The menu and the footer. A part staff never changed follows the category tree by itself.

export const MENU_PARTS = [...AUDIENCES, 'footer'] as const;
export type MenuPartId = (typeof MENU_PARTS)[number];

const label = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .regex(/^[^\p{Cc}]*$/u);
const menuLink = z.object({
  label,
  href: shopPath,
  hidden: z.boolean().default(false),
});
export const menuValueSchema = z.object({
  label: label.or(z.literal('')),
  top: z.array(menuLink).max(8),
  columns: z
    .array(
      z.object({
        title: label,
        hidden: z.boolean().default(false),
        links: z.array(menuLink).max(20),
      }),
    )
    .max(8),
  sale: z.array(menuLink).max(5),
});
export type MenuValue = z.output<typeof menuValueSchema>;
type MenuLink = MenuValue['top'][number];

const FOOTER: MenuValue = {
  label: 'Footer',
  top: [],
  columns: [
    {
      title: 'Help',
      hidden: false,
      links: [
        ['Track your order', '/track'],
        ['FAQ', '/faq'],
        ['Shipping', '/shipping'],
        ['Returns', '/returns-policy'],
        ['Size guide', '/size-guide'],
        ['Contact us', '/contact'],
      ].map(([text = '', href = '']) => link(text, href)),
    },
    {
      title: 'Company',
      hidden: false,
      links: [
        ['About us', '/about'],
        ['Privacy policy', '/privacy'],
        ['Terms and conditions', '/terms'],
        ['Sign in', '/login'],
      ].map(([text = '', href = '']) => link(text, href)),
    },
  ],
  sale: [],
};

function link(text: string, href: string): MenuLink {
  return { label: text, href, hidden: false };
}

const visibleLinks = (categories: Category[]) =>
  categories
    .filter((category) => category.kind === 'category' && !category.hidden)
    .map((category) => link(category.name, hrefOf(category.path)));

/** What a part shows until staff save one of their own. */
export function automaticPart(
  catalog: Catalog,
  settings: Settings['menu'] | null,
  part: MenuPartId,
): MenuValue {
  if (part === 'footer') return FOOTER;
  const name = catalog.categoryByPath.get(part)?.name ?? part;
  const { saleLabel, featured } = settings?.[part] ?? {
    saleLabel: `${name} sale`,
    featured: true,
  };
  const children = childrenOf(catalog, part);
  // Shop categories in tree order, whichever group they are in.
  const groups = children.filter((child) => child.kind === 'group');
  const clothing = catalog.categories.filter((category) =>
    groups.some((group) => group.path === category.parentPath),
  );
  return {
    label: name,
    // Straight under the audience: Boys, Girls and Baby.
    top: visibleLinks(children),
    columns: [
      { title: 'Clothing', hidden: false, links: visibleLinks(clothing) },
      ...(featured
        ? [
            {
              title: 'Featured',
              hidden: false,
              links: [
                link('New in', hrefOf(`${part}/new`)),
                link('Best sellers', hrefOf(`${part}/best-sellers`)),
              ],
            },
          ]
        : []),
    ],
    sale: [
      link(saleLabel, hrefOf(`${part}/sale`)),
      link('All sale', hrefOf('sale')),
    ],
  };
}

/** The parts as the shop shows them: nothing hidden, and no link that leads nowhere any more. */
export function navigationOf(
  catalog: Catalog,
  valueOf: (part: MenuPartId) => MenuValue,
  isAlive: (href: string) => boolean,
  now: Date,
) {
  const shown = (links: MenuLink[]) =>
    links
      .filter(({ hidden, href }) => !hidden && isAlive(href))
      .map(({ label: text, href }) => ({ label: text, href }));
  const columnsOf = ({ columns }: MenuValue) =>
    columns
      .filter(({ hidden }) => !hidden)
      .map(({ title, links }) => ({ title, links: shown(links) }));
  return {
    audiences: AUDIENCES.filter((id) => catalog.categoryByPath.has(id)).map(
      (id: Audience) => {
        const value = valueOf(id);
        return {
          id,
          label: value.label,
          href: hrefOf(id),
          groups: shown(value.top),
          columns: columnsOf(value),
          saleLinks: shown(value.sale),
          collectionTiles: ['new', 'best-sellers', 'sale'].flatMap((slug) =>
            categoryTile(catalog, `${id}/${slug}`, now),
          ),
        };
      },
    ),
    footer: columnsOf(valueOf('footer')).filter(
      ({ links }) => links.length > 0,
    ),
  };
}
