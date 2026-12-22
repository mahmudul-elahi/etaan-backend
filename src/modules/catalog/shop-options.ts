import type { PrismaService } from '../../core/database/prisma.service.js';
import type {
  Colour,
  Fit,
  Prisma,
  ProductType,
  Season,
  SizeGuide,
  SizeSet,
} from '../../generated/prisma/client.js';

/** What products can be made of, each list in shop order. */
export interface ShopOptions {
  colours: Colour[];
  fits: Fit[];
  seasons: Season[];
  productTypes: ProductType[];
  sizeSets: SizeSet[];
  sizeGuides: Pick<SizeGuide, 'id' | 'title' | 'sizeSetId' | 'diagram'>[];
}

export async function readOptions(
  db: PrismaService | Prisma.TransactionClient,
): Promise<ShopOptions> {
  const orderBy = { position: 'asc' } as const;
  return {
    colours: await db.colour.findMany({ orderBy }),
    fits: await db.fit.findMany({ orderBy }),
    seasons: await db.season.findMany({ orderBy }),
    productTypes: await db.productType.findMany({ orderBy }),
    sizeSets: await db.sizeSet.findMany({ orderBy }),
    sizeGuides: await db.sizeGuide.findMany({
      orderBy,
      select: { id: true, title: true, sizeSetId: true, diagram: true },
    }),
  };
}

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

/** Adult size sets already say tops or bottoms; for kids and babies the type decides. */
export function sizeGuideIdOf(
  { sizeGuides, productTypes }: ShopOptions,
  product: { sizeSet: string; productType: string },
): string {
  const type = productTypes.find(({ code }) => code === product.productType);
  const diagram = type?.bottoms ? 'bottom' : 'top';
  const guides = sizeGuides.filter((g) => g.sizeSetId === product.sizeSet);
  const guide = guides.find((g) => g.diagram === diagram) ?? guides[0];
  return guide?.id ?? product.sizeSet;
}
