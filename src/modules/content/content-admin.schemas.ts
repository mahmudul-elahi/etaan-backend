import { z } from 'zod';
import {
  id,
  line,
  multiline,
  unique,
  version,
} from '../../core/store-api/fields.js';
import { slugSchema } from '../../core/store-api/slug.js';
import { VIDEO_ID } from '../videos/video-files.js';
import { shopPath, textHref } from './links.js';
import { menuValueSchema } from './menu.js';
import { pictureSchema } from './pictures.js';

// ---- Home page and announcement ----

const rail = z
  .object({
    category: z.string().max(200).nullish(),
    /** What staff put together; then the category doesn't count. */
    collection: id.nullish(),
    sort: z.enum([
      'relevance',
      'newest',
      'best_selling',
      'price_asc',
      'price_desc',
      'name_asc',
    ]),
    pageSize: z.int().min(1).max(24),
  })
  .transform(({ category, collection, ...rest }) => ({
    ...rest,
    ...(category && { category }),
    ...(collection && { collection }),
  }));
const placed = {
  /** Made by us; left out for a new one. */
  id: id.nullish(),
  hidden: z.boolean().default(false),
};
const banner = {
  /** Null: the first picture of the video. */
  desktopImage: pictureSchema.nullable(),
  mobileImage: pictureSchema.nullable(),
  /** Left out: the one it has stays. */
  video: z
    .object({ videoId: z.string().regex(VIDEO_ID), alt: line(1, 200) })
    .nullable()
    .optional(),
  href: shopPath,
};

const homeSection = z.discriminatedUnion('type', [
  z.object({
    ...placed,
    type: z.literal('heroBanner'),
    ...banner,
    title: line(1, 80),
    ctaLabel: line(1, 40),
  }),
  z.object({ ...placed, type: z.literal('promoBanner'), ...banner }),
  z.object({
    ...placed,
    type: z.literal('tileGrid'),
    title: line(1, 80),
    tiles: z
      .array(
        z.object({ title: line(1, 60), href: shopPath, image: pictureSchema }),
      )
      .min(1)
      .max(24),
  }),
  z.object({
    ...placed,
    type: z.literal('tabbedRail'),
    title: line(1, 80),
    tabs: z
      .array(z.object({ label: line(1, 40), query: rail }))
      .min(1)
      .max(8),
  }),
  z.object({
    ...placed,
    type: z.literal('productRail'),
    title: line(1, 80),
    query: rail,
    viewAllHref: shopPath,
  }),
]);
export const homeSchema = z.object({
  version,
  sections: z
    .array(homeSection)
    .max(20)
    .refine((list) => unique(list.flatMap((section) => section.id ?? []))),
});
export const announcementSchema = z.object({
  version,
  messages: z.array(line(1, 120)).max(5),
  href: shopPath.nullable(),
});

// ---- Text pages ----

/** Texts are plain: a tag in one is a mistake, or somebody trying something. */
const noTags = (text: string) => !/<\/?[a-z!][^>]*>/i.test(text);
const plain = (min: number, max: number) => multiline(min, max).refine(noTags);

/** Spaces at the ends count: "read " + "our terms". */
const part = z
  .string()
  .min(1)
  .max(2000)
  .regex(/^(?:[^\p{Cc}]|\n)*$/u)
  .refine(noTags);
const textSchema = z.union([
  plain(1, 5000),
  z
    .array(
      z.object({
        text: part,
        bold: z.literal(true).optional(),
        href: textHref.optional(),
      }),
    )
    .min(1)
    .max(100),
]);
/** Part of links to the page: it stays when the text changes. Made by us when it is missing. */
const anchorId = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,80}$/)
  .optional();
const block = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('heading'),
    anchorId,
    level: z.literal([2, 3]),
    text: plain(1, 200),
  }),
  z.object({ type: z.literal('paragraph'), anchorId, text: textSchema }),
  z.object({
    type: z.literal('list'),
    anchorId,
    ordered: z.boolean(),
    items: z.array(textSchema).min(1).max(100),
  }),
]);
export const pageSchema = z.object({
  version,
  title: plain(1, 100),
  description: plain(0, 300),
  blocks: z.array(block).max(200),
  faq: z
    .array(
      z.object({ anchorId, question: plain(1, 300), answer: plain(1, 5000) }),
    )
    .max(100)
    .nullish(),
});
export const pageCreateSchema = z.object({
  title: plain(1, 100),
  slug: slugSchema.min(2).max(60),
});

// ---- Size guides ----

const MEASURE_POINTS = [
  'chest',
  'length',
  'shoulder',
  'sleeve',
  'waist',
  'hip',
  'inseam',
  'outseam',
] as const;

export const sizeGuideSchema = z
  .object({
    version,
    title: line(1, 80),
    diagram: z.enum(['top', 'bottom']),
    measurements: z
      .array(
        z.object({
          point: z.enum(MEASURE_POINTS),
          label: line(1, 60),
          howTo: line(0, 300),
        }),
      )
      .min(1)
      .max(MEASURE_POINTS.length)
      .refine((list) => unique(list.map(({ point }) => point))),
    sizes: z
      .array(
        z.object({
          code: line(1, 20),
          /** 0: not measured yet. The shop leaves such a size out. */
          cm: z.array(z.number().min(0).max(500)).max(MEASURE_POINTS.length),
        }),
      )
      .min(1)
      .max(40)
      .refine((list) => unique(list.map(({ code }) => code))),
    /** Products of these categories show this guide. */
    categoryIds: z.array(z.string().max(200)).max(200).refine(unique),
  })
  .refine(
    ({ measurements, sizes }) =>
      sizes.every(({ cm }) => cm.length === measurements.length),
    { path: ['sizes'] },
  );
export const sizeGuideCreateSchema = z.object({
  title: line(1, 80),
  copyOf: id,
  sizeSet: id.nullable(),
});

// ---- Menu ----

export const menuPartSchema = menuValueSchema.extend({ version });

export type HomeInput = z.output<typeof homeSchema>;
export type AnnouncementInput = z.output<typeof announcementSchema>;
export type PageInput = z.output<typeof pageSchema>;
export type PageCreate = z.output<typeof pageCreateSchema>;
export type SizeGuideInput = z.output<typeof sizeGuideSchema>;
export type SizeGuideCreate = z.output<typeof sizeGuideCreateSchema>;
export type MenuInput = z.output<typeof menuPartSchema>;
