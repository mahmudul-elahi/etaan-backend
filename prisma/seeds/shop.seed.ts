import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { CATEGORIES } from './data/categories.js';
import { COLOURS, FITS, PRODUCT_TYPES, SEASONS } from './data/options.js';
import { SETTINGS } from './data/settings.js';
import { SIZE_GUIDES } from './data/size-guides.js';
import { SIZE_SETS } from './data/sizes.js';

const inOrder = <T>(rows: T[]) =>
  rows.map((row, position) => ({ ...row, position }));

/**
 * What the shop can't do without, in production too: colours, sizes and the other choices, size
 * guides, the category tree, and the home page, menu, announcement, delivery and store settings.
 * Only fills what is empty: staff rename and remove these, and what they removed must not come back.
 */
export async function seedShop(prisma: PrismaClient): Promise<void> {
  await prisma.$transaction(async (tx) => {
    // As CatalogStore.write does: running servers read the catalogue again.
    await tx.catalogState.update({
      where: { id: 1 },
      data: { revision: { increment: 1 } },
    });

    const skipDuplicates = true;
    const ifEmpty = async (
      count: Promise<number>,
      fill: () => Promise<{ count: number }>,
    ) => ((await count) === 0 ? fill() : { count: 0 });
    const added = {
      colours: await ifEmpty(tx.colour.count(), () =>
        tx.colour.createMany({ data: inOrder(COLOURS) }),
      ),
      fits: await ifEmpty(tx.fit.count(), () =>
        tx.fit.createMany({ data: inOrder(FITS) }),
      ),
      seasons: await ifEmpty(tx.season.count(), () =>
        tx.season.createMany({ data: inOrder(SEASONS) }),
      ),
      types: await ifEmpty(tx.productType.count(), () =>
        tx.productType.createMany({ data: inOrder(PRODUCT_TYPES) }),
      ),
      sizes: await ifEmpty(tx.sizeSet.count(), () =>
        tx.sizeSet.createMany({ data: inOrder(SIZE_SETS) }),
      ),
      guides: await ifEmpty(tx.sizeGuide.count(), () =>
        tx.sizeGuide.createMany({ data: inOrder(SIZE_GUIDES) }),
      ),
      categories: await ifEmpty(tx.category.count(), () =>
        tx.category.createMany({ data: inOrder(CATEGORIES) }),
      ),
      settings: await tx.siteSetting.createMany({
        data: Object.entries(SETTINGS).map(([key, value]) => ({ key, value })),
        skipDuplicates,
      }),
    };
    for (const [name, { count }] of Object.entries(added))
      console.log(`${name.padEnd(10)} ${count} added`);
  });
}
