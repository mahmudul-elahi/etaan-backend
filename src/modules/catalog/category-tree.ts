import type { Category } from '../../generated/prisma/client.js';
import type {
  Catalog,
  CatalogProduct,
  PricedProduct,
} from './catalog.types.js';
import {
  audienceOf,
  categoriesOf,
  coverOf,
  priceAt,
  toImage,
} from './product-facts.js';

type Tree = Pick<Catalog, 'categories' | 'categoryByPath'>;

export const hrefOf = (path: string) => `/c/${path}`;

export const childrenOf = ({ categories }: Tree, path: string | null) =>
  categories.filter((category) => category.parentPath === path);

/** How the shop refers to a category; its id is its path. */
export function toSummary(category: Category) {
  const segments = category.path.split('/');
  return {
    id: category.path,
    slug: segments.at(-1) ?? category.path,
    path: segments,
    name: category.name,
    kind: category.kind,
    href: hrefOf(category.path),
    ...(category.formerPaths.length > 0 && {
      formerPaths: category.formerPaths,
    }),
  };
}

/** The picture staff gave it, for shared links. */
export const categoryImage = ({
  imageMediaId: mediaId,
  imageAlt,
  imageWidth: width,
  imageHeight: height,
}: Category) =>
  mediaId && width && height
    ? toImage({ mediaId, src: null, alt: imageAlt ?? '', width, height })
    : null;

/** Those staff put in front first, in their order; the rest as it was. */
export function inShopOrder<P extends { id: string }>(
  { frontProducts }: Pick<Category, 'frontProducts'>,
  products: P[],
): P[] {
  if (frontProducts.length === 0) return products;
  const byId = new Map(products.map((product) => [product.id, product]));
  const front = frontProducts.flatMap((id) => byId.get(id) ?? []);
  return [
    ...front,
    ...products.filter(({ id }) => !frontProducts.includes(id)),
  ];
}

/** Men → Topwear → Shirts, as links. */
export function breadcrumbsOf(tree: Tree, category: Category) {
  const chain: { label: string; href: string }[] = [];
  let node: Category | undefined = category;
  while (node) {
    chain.unshift({ label: node.name, href: hrefOf(node.path) });
    node = node.parentPath
      ? tree.categoryByPath.get(node.parentPath)
      : undefined;
  }
  return chain;
}

/** Every category a product is in: its own and those above them, up to the audience. */
export function pathsOf(
  { categoryByPath }: Pick<Tree, 'categoryByPath'>,
  product: Pick<CatalogProduct, 'categoryPath' | 'ageGroupPath'>,
): string[] {
  const paths = new Set<string>();
  for (const own of categoriesOf(product))
    for (
      let path: string | null | undefined = own;
      path && !paths.has(path);
      path = categoryByPath.get(path)?.parentPath
    )
      paths.add(path);
  return [...paths];
}

/** A category staff can choose products by. What is in a collection changes by itself. */
export const isChoice = (category: Category | undefined) =>
  category !== undefined && category.kind !== 'collection';

/** The products a category page shows, priced for `now`, in catalogue order. */
export function productsIn(
  catalog: Catalog,
  category: Category,
  now: Date,
): PricedProduct[] {
  const priced = catalog.active.map((product) =>
    priceAt(catalog, product, now),
  );
  // A collection with nothing above it is about the whole shop.
  const wholeShop = category.kind === 'collection' && !category.parentPath;
  const audience = audienceOf(category.path);
  const shown = wholeShop
    ? priced
    : priced.filter((p) => audienceOf(p.categoryPath) === audience);

  switch (category.kind) {
    case 'audience':
      return shown;
    case 'group': {
      const paths = childrenOf(catalog, category.path).map((c) => c.path);
      return shown.filter((p) =>
        categoriesOf(p).some((path) => paths.includes(path)),
      );
    }
    case 'collection':
      if (category.rule === 'new')
        return shown.filter((p) => catalog.newIds.has(p.id));
      if (category.rule === 'best_sellers')
        return shown.filter((p) => catalog.bestSellerIds.has(p.id));
      return shown.filter((p) => p.currentCompareAt !== null);
    case 'category':
      return shown.filter((p) => categoriesOf(p).includes(category.path));
  }
}

/** A picture link to a category, showing its best seller. Empty when there is nothing to show. */
export function categoryTile(catalog: Catalog, path: string, now: Date) {
  const category = catalog.categoryByPath.get(path);
  if (!category) return [];
  const [best = catalog.active[0]] = productsIn(catalog, category, now).sort(
    (a, b) => a.salesRank - b.salesRank,
  );
  const image = best && coverOf(best).main;
  return image ? [{ title: category.name, href: hrefOf(path), image }] : [];
}
