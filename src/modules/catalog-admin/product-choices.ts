import type { Category, Product } from '../../generated/prisma/client.js';
import { badChoice } from '../../core/store-api/store-error.js';
import { audienceOf } from '../catalog/product-facts.js';
import { sizesOf, type ShopOptions } from '../catalog/shop-options.js';
import type { ProductInput } from './product.schemas.js';

/** Age groups are the categories straight under Juniors: Boys, Girls, Baby. */
export const isAgeGroup = (category: Category) =>
  category.kind === 'category' && category.parentPath === 'juniors';

/** Which sizes a product here comes in; null when products can't be put here. */
export const sizeSetFor = (
  category: Category | undefined,
  ageGroup: Category | undefined,
): string | null =>
  category?.kind === 'category' && category.sizeSet
    ? (ageGroup?.ageSizeSet ?? category.sizeSet)
    : null;

/** On offer, or on the product already: a hidden entry stays on what has it. */
const known = (
  list: { code: string; hidden: boolean }[],
  code: string | null,
  kept: string | null | undefined,
) =>
  code === null ||
  list.some(
    (option) => option.code === code && (!option.hidden || code === kept),
  );

type Choices = Pick<Product, 'productType' | 'fit' | 'season' | 'colours'>;

/** Checks every choice against what is on offer. Returns the size set the product gets. */
export function checkChoices(
  input: Pick<
    ProductInput,
    keyof Choices | 'categoryId' | 'ageGroup' | 'sizes'
  >,
  categories: Category[],
  options: ShopOptions,
  before?: Choices,
): string {
  const at = (path: string) => categories.find((c) => c.path === path);
  const ageGroup = input.ageGroup ? at(input.ageGroup) : undefined;
  const sizeSet = sizeSetFor(at(input.categoryId), ageGroup);
  if (!sizeSet) throw badChoice('categoryId');
  if (input.ageGroup) {
    if (
      !ageGroup ||
      !isAgeGroup(ageGroup) ||
      audienceOf(input.categoryId) !== 'juniors'
    )
      throw badChoice('ageGroup');
  }
  if (!known(options.productTypes, input.productType, before?.productType))
    throw badChoice('productType');
  if (!known(options.fits, input.fit, before?.fit)) throw badChoice('fit');
  if (!known(options.seasons, input.season, before?.season))
    throw badChoice('season');
  if (
    !input.colours.every((code) =>
      known(
        options.colours,
        code,
        before?.colours.find((colour) => colour === code),
      ),
    )
  )
    throw badChoice('colours');
  const sizes = sizesOf(options, sizeSet);
  if (!input.sizes.every((size) => sizes.includes(size)))
    throw badChoice('sizes');
  return sizeSet;
}
