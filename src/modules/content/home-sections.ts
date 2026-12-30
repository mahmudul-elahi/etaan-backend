import type { Video } from '../../generated/prisma/client.js';
import type { Catalog } from '../catalog/catalog.types.js';
import { categoryTile } from '../catalog/category-tree.js';
import { photoUrl } from '../catalog/product-facts.js';
import {
  cutsOf,
  toCut,
  toVideo,
  type StoredCut,
} from '../videos/video-files.js';
import type { Section } from './content.schemas.js';
import { shownPicture, type Picture } from './pictures.js';

type Banner = Extract<Section, { type: 'heroBanner' | 'promoBanner' }>;
type TileGrid = Extract<Section, { type: 'tileGrid' }>;
type Videos = Map<string, Video>;

export const isBanner = (section: Section): section is Banner =>
  section.type === 'heroBanner' || section.type === 'promoBanner';

export type StoredTile = NonNullable<TileGrid['tiles']>[number];

const tilesOf = ({ tiles, categories = [] }: TileGrid): StoredTile[] =>
  tiles ?? categories.map((category) => ({ category }));

const shownTiles = (catalog: Catalog, grid: TileGrid, now: Date) =>
  tilesOf(grid).flatMap((tile) =>
    'category' in tile
      ? categoryTile(catalog, tile.category, now)
      : [{ ...tile, image: shownPicture(tile.image) }],
  );

/** A section that isn't a banner, with its tiles as a page needs them. */
function shown(catalog: Catalog, section: Exclude<Section, Banner>, now: Date) {
  const { id: _id, hidden: _hidden, ...rest } = section;
  if (rest.type !== 'tileGrid') return rest;
  const { categories: _categories, ...grid } = rest;
  return { ...grid, tiles: shownTiles(catalog, rest, now) };
}

/** The first picture of a version, where staff chose none. */
const firstPicture = ({ poster }: StoredCut, alt: string): Picture => ({
  src: photoUrl({ mediaId: poster.mediaId, src: null }),
  alt,
  width: poster.width,
  height: poster.height,
});

/** A banner always has both pictures. Without them, and until its video is ready, there is none. */
function shopBanner(section: Banner, videos: Videos) {
  const { id: _id, hidden: _hidden, video, ...banner } = section;
  const cuts = video ? cutsOf(videos.get(video.videoId)) : null;
  const picture = (chosen: Picture | null, cut?: StoredCut) => {
    if (chosen) return shownPicture(chosen);
    return cut && video ? firstPicture(cut, video.alt) : null;
  };
  const desktopImage = picture(banner.desktopImage, cuts?.desktop);
  const mobileImage = picture(banner.mobileImage, cuts?.mobile);
  if (!desktopImage || !mobileImage) return null;
  return {
    ...banner,
    desktopImage,
    mobileImage,
    video: cuts && {
      desktop: toCut(cuts.desktop),
      mobile: toCut(cuts.mobile),
    },
  };
}

/** A banner as staff left it. */
function adminBanner(section: Banner, videos: Videos) {
  const { id: _id, hidden: _hidden, video, ...banner } = section;
  const found = video && videos.get(video.videoId);
  return {
    ...banner,
    desktopImage: banner.desktopImage && shownPicture(banner.desktopImage),
    mobileImage: banner.mobileImage && shownPicture(banner.mobileImage),
    video: found ? { ...toVideo(found), alt: video.alt } : null,
  };
}

/** What staff know a section by; the seeder's have none of their own. */
export const idOf = ({ id }: Section, index: number) =>
  id ?? `section-${index + 1}`;

/** For the shop: without what is hidden. */
export const shopSections = (
  catalog: Catalog,
  sections: Section[],
  videos: Videos,
  now: Date,
) =>
  sections
    .filter(({ hidden }) => !hidden)
    .map((section) =>
      isBanner(section)
        ? shopBanner(section, videos)
        : shown(catalog, section, now),
    )
    .filter((section) => section !== null);

/** For staff: all of them, each with an id. */
export const adminSections = (
  catalog: Catalog,
  sections: Section[],
  videos: Videos,
  now: Date,
) =>
  sections.map((section, index) => ({
    id: idOf(section, index),
    hidden: section.hidden ?? false,
    ...(isBanner(section)
      ? adminBanner(section, videos)
      : shown(catalog, section, now)),
  }));

const queriesOf = (section: Section) => {
  if (section.type === 'productRail') return [section.query];
  if (section.type === 'tabbedRail')
    return section.tabs.map(({ query }) => query);
  return [];
};

/** The collections staff put together that these sections show. */
export const collectionsIn = (sections: Section[]): string[] =>
  sections.flatMap(queriesOf).flatMap(({ collection }) => collection ?? []);

export const categoriesIn = (sections: Section[]): string[] =>
  sections.flatMap(queriesOf).flatMap(({ category }) => category ?? []);

export const videosIn = (sections: Section[]): string[] =>
  sections.flatMap((section) =>
    isBanner(section) && section.video ? [section.video.videoId] : [],
  );

export const picturesIn = (sections: Section[]): Picture[] =>
  sections.flatMap((section) => {
    if (isBanner(section))
      return [section.desktopImage, section.mobileImage].filter(
        (picture) => picture !== null,
      );
    if (section.type !== 'tileGrid') return [];
    return tilesOf(section).flatMap((tile) =>
      'image' in tile ? [tile.image] : [],
    );
  });
