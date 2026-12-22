import type {
  CategoryKind,
  CollectionRule,
} from '../../../src/generated/prisma/enums.js';

interface StartingCategory {
  path: string;
  kind: CategoryKind;
  name: string;
  parentPath?: string;
  rule?: CollectionRule;
  sizeSet?: string;
  ageSizeSet?: string;
}

/**
 * The category tree a new shop starts with. The storefront's menu, home page and age groups count
 * on these paths. Staff add, rename and reorder shop categories from the console afterwards.
 */
export const CATEGORIES: StartingCategory[] = [
  { path: 'men', kind: 'audience', name: 'Men' },
  { path: 'men/topwear', kind: 'group', name: 'Topwear', parentPath: 'men' },
  {
    path: 'men/bottomwear',
    kind: 'group',
    name: 'Bottomwear',
    parentPath: 'men',
  },
  {
    path: 'men/shirts',
    kind: 'category',
    name: 'Shirts',
    parentPath: 'men/topwear',
    sizeSet: 'men-tops',
  },
  {
    path: 'men/t-shirts',
    kind: 'category',
    name: 'T-shirts',
    parentPath: 'men/topwear',
    sizeSet: 'men-tops',
  },
  {
    path: 'men/polos',
    kind: 'category',
    name: 'Polos',
    parentPath: 'men/topwear',
    sizeSet: 'men-tops',
  },
  {
    path: 'men/panjabi',
    kind: 'category',
    name: 'Panjabi',
    parentPath: 'men/topwear',
    sizeSet: 'men-tops',
  },
  {
    path: 'men/trousers',
    kind: 'category',
    name: 'Trousers',
    parentPath: 'men/bottomwear',
    sizeSet: 'men-bottoms',
  },
  {
    path: 'men/jeans',
    kind: 'category',
    name: 'Jeans',
    parentPath: 'men/bottomwear',
    sizeSet: 'men-bottoms',
  },
  {
    path: 'men/new',
    kind: 'collection',
    name: 'New in',
    parentPath: 'men',
    rule: 'new',
  },
  {
    path: 'men/best-sellers',
    kind: 'collection',
    name: 'Best sellers',
    parentPath: 'men',
    rule: 'best_sellers',
  },
  {
    path: 'men/sale',
    kind: 'collection',
    name: 'Sale',
    parentPath: 'men',
    rule: 'sale',
  },
  { path: 'women', kind: 'audience', name: 'Women' },
  {
    path: 'women/topwear',
    kind: 'group',
    name: 'Tops & dresses',
    parentPath: 'women',
  },
  {
    path: 'women/bottomwear',
    kind: 'group',
    name: 'Bottoms',
    parentPath: 'women',
  },
  {
    path: 'women/tops',
    kind: 'category',
    name: 'Tops',
    parentPath: 'women/topwear',
    sizeSet: 'women-tops',
  },
  {
    path: 'women/kurtis',
    kind: 'category',
    name: 'Kurtis',
    parentPath: 'women/topwear',
    sizeSet: 'women-tops',
  },
  {
    path: 'women/dresses',
    kind: 'category',
    name: 'Dresses',
    parentPath: 'women/topwear',
    sizeSet: 'women-tops',
  },
  {
    path: 'women/trousers',
    kind: 'category',
    name: 'Trousers',
    parentPath: 'women/bottomwear',
    sizeSet: 'women-bottoms',
  },
  {
    path: 'women/jeans',
    kind: 'category',
    name: 'Jeans',
    parentPath: 'women/bottomwear',
    sizeSet: 'women-bottoms',
  },
  {
    path: 'women/new',
    kind: 'collection',
    name: 'New in',
    parentPath: 'women',
    rule: 'new',
  },
  {
    path: 'women/best-sellers',
    kind: 'collection',
    name: 'Best sellers',
    parentPath: 'women',
    rule: 'best_sellers',
  },
  {
    path: 'women/sale',
    kind: 'collection',
    name: 'Sale',
    parentPath: 'women',
    rule: 'sale',
  },
  { path: 'juniors', kind: 'audience', name: 'Juniors' },
  {
    path: 'juniors/topwear',
    kind: 'group',
    name: 'Tops & dresses',
    parentPath: 'juniors',
  },
  {
    path: 'juniors/bottomwear',
    kind: 'group',
    name: 'Bottoms',
    parentPath: 'juniors',
  },
  {
    path: 'juniors/t-shirts',
    kind: 'category',
    name: 'T-shirts',
    parentPath: 'juniors/topwear',
    sizeSet: 'kids',
  },
  {
    path: 'juniors/shirts',
    kind: 'category',
    name: 'Shirts',
    parentPath: 'juniors/topwear',
    sizeSet: 'kids',
  },
  {
    path: 'juniors/dresses',
    kind: 'category',
    name: 'Dresses',
    parentPath: 'juniors/topwear',
    sizeSet: 'kids',
  },
  {
    path: 'juniors/trousers',
    kind: 'category',
    name: 'Trousers',
    parentPath: 'juniors/bottomwear',
    sizeSet: 'kids',
  },
  {
    path: 'juniors/boys',
    kind: 'category',
    name: 'Boys',
    parentPath: 'juniors',
  },
  {
    path: 'juniors/girls',
    kind: 'category',
    name: 'Girls',
    parentPath: 'juniors',
  },
  {
    path: 'juniors/baby',
    kind: 'category',
    name: 'Baby',
    parentPath: 'juniors',
    ageSizeSet: 'baby',
  },
  {
    path: 'juniors/new',
    kind: 'collection',
    name: 'New in',
    parentPath: 'juniors',
    rule: 'new',
  },
  {
    path: 'juniors/best-sellers',
    kind: 'collection',
    name: 'Best sellers',
    parentPath: 'juniors',
    rule: 'best_sellers',
  },
  {
    path: 'juniors/sale',
    kind: 'collection',
    name: 'Sale',
    parentPath: 'juniors',
    rule: 'sale',
  },
  { path: 'sale', kind: 'collection', name: 'Sale', rule: 'sale' },
];
