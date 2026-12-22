import { readFile } from 'node:fs/promises';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { CATEGORIES } from './data/categories.js';
import { COLOURS } from './data/options.js';

/** A product of data/products.json, exported from the storefront's mock catalogue. */
interface DemoProduct {
  id: string;
  slug: string;
  name: string;
  /** The main category, then an age group. */
  categories: string[];
  productType: string;
  fit?: string;
  season?: string;
  sizeSet: string;
  sizes: string[];
  colours: string[];
  price: number;
  compareAtPrice?: number;
  flashPrice?: number;
  publishedAt: string;
  salesRank: number;
  /** Per colour, then per size. */
  stock: number[];
}

const DAY = 24 * 3_600_000;
const SALE_ID = 'flash-weekend';
const SAMPLE =
  'This is sample text for development. The real page text will come from the content team.';

/**
 * The storefront's demo shop: 120 products with stock and placeholder photos, a running flash sale
 * and sample text pages, on top of what shop.seed.ts adds. Products are only added to a catalogue that has none, so running it again
 * never touches what was edited.
 */
export async function seedStorefront(prisma: PrismaClient): Promise<void> {
  await prisma.$transaction(
    async (tx) => {
      // As CatalogStore.write does: running servers read the catalogue again.
      await tx.catalogState.update({
        where: { id: 1 },
        data: { revision: { increment: 1 } },
      });

      for (const { path, name } of CATEGORIES)
        await tx.category.updateMany({
          where: { path, description: '' },
          data: {
            description: `Sample description for ${name}. The real text comes from the content team.`,
          },
        });

      if ((await tx.product.count()) === 0) {
        const file = new URL('./data/products.json', import.meta.url);
        const products = JSON.parse(
          await readFile(file, 'utf8'),
        ) as DemoProduct[];
        await tx.product.createMany({ data: products.map(toProduct) });
        await tx.productSku.createMany({ data: products.flatMap(toSkus) });
        await tx.productPhoto.createMany({ data: products.flatMap(toPhotos) });
        console.log(`products  ${products.length}`);

        // Started yesterday, so it is running whatever the time zone.
        const startsAt = new Date(Date.now() - DAY);
        await tx.flashSale.create({
          data: {
            id: SALE_ID,
            title: 'Flash sale',
            startsAt,
            endsAt: new Date(startsAt.getTime() + 30 * DAY),
            items: {
              create: products.flatMap(({ id, flashPrice }) =>
                flashPrice ? [{ productId: id, price: flashPrice }] : [],
              ),
            },
          },
        });
      }

      const { count } = await tx.contentPage.createMany({
        data: PAGES,
        skipDuplicates: true,
      });
      console.log(`pages     ${count} added`);
    },
    { timeout: 60_000 },
  );
}

const toProduct = (product: DemoProduct) => {
  const [categoryPath = '', ageGroupPath] = product.categories;
  const publishedAt = new Date(product.publishedAt);
  const height = categoryPath.startsWith('men/')
    ? 183
    : categoryPath.startsWith('women/')
      ? 170
      : null;
  return {
    id: product.id,
    slug: product.slug,
    name: product.name,
    description:
      'Sample product description for development. Real product text will come from the catalogue.',
    details: [
      'Sample detail: soft woven fabric',
      'Sample detail: made in Bangladesh',
    ],
    care: [
      'Machine wash cold, inside out',
      'Do not bleach; iron on medium heat',
    ],
    categoryPath,
    ageGroupPath,
    productType: product.productType,
    fit: product.fit,
    season: product.season,
    status: 'active' as const,
    colours: product.colours,
    sizeSet: product.sizeSet,
    sizes: product.sizes,
    price: product.price,
    compareAtPrice: product.compareAtPrice,
    ...(height && { modelSize: product.sizes[1], modelHeightCm: height }),
    salesRank: product.salesRank,
    everPublished: true,
    publishedAt,
    updatedAt: publishedAt,
  };
};

const toSkus = ({ id, colours, sizes, stock }: DemoProduct) =>
  colours.flatMap((colour, c) =>
    sizes.map((size, s) => ({
      productId: id,
      colour,
      size,
      qty: stock[c * sizes.length + s] ?? 0,
    })),
  );

const colourName = (code: string) =>
  COLOURS.find((colour) => colour.code === code)?.name ?? code;

/** The pictures the storefront ships in public/mock/products: front and back of each colour. */
const toPhotos = ({ id, name, productType, colours }: DemoProduct) =>
  colours
    .flatMap((colour) =>
      (['front', 'back'] as const).map((side) => ({ colour, side })),
    )
    .map(({ colour, side }, position) => ({
      productId: id,
      position,
      colour,
      alt: `${name}, ${colourName(colour)}, ${side} view`,
      mediaId: `seed_${productType}_${colour}_${side}`,
      src: `/mock/products/${productType}-${colour}-${side}.webp`,
      width: 1200,
      height: 1500,
    }));

const PAGES = [
  { slug: 'about', title: 'About us' },
  { slug: 'shipping', title: 'Shipping and delivery' },
  { slug: 'returns-policy', title: 'Returns and exchanges' },
  { slug: 'privacy', title: 'Privacy policy' },
  { slug: 'terms', title: 'Terms and conditions' },
  { slug: 'contact', title: 'Contact us' },
  {
    slug: 'faq',
    title: 'Help and FAQ',
    faq: [1, 2, 3].map((n) => ({
      anchorId: `faq-${n}`,
      question: `Sample question ${n}?`,
      answer: 'Sample answer. The real answer will come from the content team.',
    })),
  },
].map((page) => ({
  ...page,
  description: SAMPLE,
  blocks: [
    { type: 'paragraph', anchorId: 'intro', text: SAMPLE },
    {
      type: 'heading',
      anchorId: 'section-1',
      level: 2,
      text: 'Sample section',
    },
    {
      type: 'list',
      anchorId: 'section-1-list',
      ordered: false,
      items: ['Sample point one', 'Sample point two', 'Sample point three'],
    },
  ],
}));
