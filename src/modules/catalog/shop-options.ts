import type { PrismaService } from '../../core/database/prisma.service.js';
import type {
  Category,
  Colour,
  Fit,
  Prisma,
  Product,
  ProductType,
  Season,
  SizeGuide,
  SizeSet,
} from '../../generated/prisma/client.js';
import { measuredRows } from './size-guide.js';

/** What products can be made of, each list in shop order. */
export interface ShopOptions {
  colours: Colour[];
  fits: Fit[];
  seasons: Season[];
  productTypes: ProductType[];
  sizeSets: SizeSet[];
  /** Those with at least one measured size: the shop shows no empty ones. */
  sizeGuides: Pick<SizeGuide, 'id' | 'title' | 'sizeSetId' | 'diagram'>[];
}

export async function readOptions(
  db: PrismaService | Prisma.TransactionClient,
): Promise<ShopOptions> {
  const orderBy = { position: 'asc' } as const;
  const guides = await db.sizeGuide.findMany({
    where: { deletedAt: null },
    orderBy,
  });
  return {
    colours: await db.colour.findMany({ orderBy }),
    fits: await db.fit.findMany({ orderBy }),
    seasons: await db.season.findMany({ orderBy }),
    productTypes: await db.productType.findMany({ orderBy }),
    sizeSets: await db.sizeSet.findMany({ orderBy }),
    sizeGuides: guides
      .filter((guide) => measuredRows(guide) !== null)
      .map(({ id, title, sizeSetId, diagram }) => ({
        id,
        title,
        sizeSetId,
        diagram,
      })),
  };
}

/** What new products can be made of: hidden entries only stay on those that have them. */
export const choices = <T extends { hidden: boolean }>(list: T[]) =>
  list.filter(({ hidden }) => !hidden);

/** `{ code, label }`; a code that is no longer in the list is its own label. */
export const labelled = (
  list: { code: string; name: string }[],
  code: string,
) => ({
  code,
  label: list.find((option) => option.code === code)?.name ?? code,
});

export function colourOf({ colours }: ShopOptions, code: string) {
  const colour = colours.find((option) => option.code === code);
  return {
    code,
    name: colour?.name ?? code,
    swatch: colour?.swatch ?? '#CCCCCC',
  };
}

/** The sizes of a set, smallest first. */
export const sizesOf = ({ sizeSets }: ShopOptions, id: string) =>
  sizeSets.find((set) => set.id === id)?.sizes ?? [];

/**
 * The guide staff gave its category or age group, else the one of its size set. Adult size sets
 * already say tops or bottoms; for kids and babies the type decides.
 */
export function sizeGuideIdOf(
  {
    options: { sizeGuides, productTypes },
    categoryByPath,
  }: {
    options: ShopOptions;
    categoryByPath: Map<string, Pick<Category, 'sizeGuideId'>>;
  },
  product: Pick<
    Product,
    'sizeSet' | 'productType' | 'categoryPath' | 'ageGroupPath'
  >,
): string {
  for (const path of [product.categoryPath, product.ageGroupPath]) {
    const chosen = categoryByPath.get(path ?? '')?.sizeGuideId;
    if (chosen && sizeGuides.some(({ id }) => id === chosen)) return chosen;
  }
  const type = productTypes.find(({ code }) => code === product.productType);
  const diagram = type?.bottoms ? 'bottom' : 'top';
  const guides = sizeGuides.filter((g) => g.sizeSetId === product.sizeSet);
  const guide = guides.find((g) => g.diagram === diagram) ?? guides[0];
  return guide?.id ?? product.sizeSet;
}
