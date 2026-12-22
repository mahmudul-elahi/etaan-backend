import type { Category } from '../../generated/prisma/client.js';
import type { Catalog } from '../catalog/catalog.types.js';
import { categoryTile, childrenOf, hrefOf } from '../catalog/category-tree.js';
import { AUDIENCES } from '../catalog/product-facts.js';
import type { Settings } from './content.schemas.js';

const link = (label: string, path: string) => ({ label, href: hrefOf(path) });

const visibleLinks = (categories: Category[]) =>
  categories
    .filter((category) => category.kind === 'category' && !category.hidden)
    .map((category) => link(category.name, category.path));

export function navigationOf(
  catalog: Catalog,
  menu: Settings['menu'] | null,
  now: Date,
) {
  return AUDIENCES.flatMap((id) => {
    const audience = catalog.categoryByPath.get(id);
    if (!audience) return [];
    const label = audience.name;
    const { saleLabel, featured } = menu?.[id] ?? {
      saleLabel: `${label} sale`,
      featured: true,
    };
    const children = childrenOf(catalog, id);
    // Shop categories in tree order, whichever group they are in.
    const groups = children.filter((child) => child.kind === 'group');
    const clothing = catalog.categories.filter((category) =>
      groups.some((group) => group.path === category.parentPath),
    );
    return {
      id,
      label,
      href: hrefOf(id),
      // Straight under the audience: Boys, Girls and Baby.
      groups: visibleLinks(children),
      columns: [
        { title: 'Clothing', links: visibleLinks(clothing) },
        ...(featured
          ? [
              {
                title: 'Featured',
                links: [
                  link('New in', `${id}/new`),
                  link('Best sellers', `${id}/best-sellers`),
                ],
              },
            ]
          : []),
      ],
      saleLinks: [link(saleLabel, `${id}/sale`), link('All sale', 'sale')],
      collectionTiles: ['new', 'best-sellers', 'sale'].flatMap((slug) =>
        categoryTile(catalog, `${id}/${slug}`, now),
      ),
    };
  });
}
