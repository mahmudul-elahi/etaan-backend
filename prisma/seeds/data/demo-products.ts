import { readFile } from 'node:fs/promises';
import { COLOURS } from './options.js';

/** A product of products.json, exported from the storefront's mock catalogue. */
export interface DemoProduct {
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

export const readDemoProducts = async () =>
  JSON.parse(
    await readFile(new URL('./products.json', import.meta.url), 'utf8'),
  ) as DemoProduct[];

export const colourName = (code: string) =>
  COLOURS.find((colour) => colour.code === code)?.name ?? code;

/** The pictures the storefront ships in public/mock/products: front and back of each colour. */
export const toPhotos = ({ id, name, productType, colours }: DemoProduct) =>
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
