import type { Catalog } from '../catalog/catalog.types.js';
import { categoryTile } from '../catalog/category-tree.js';
import { mediaIdOf, photoUrl } from '../catalog/product-facts.js';
import type { Section } from './content.schemas.js';

type Banner = Extract<Section, { type: 'heroBanner' | 'promoBanner' }>;
export type Picture = Banner['desktopImage'];
type TileGrid = Extract<Section, { type: 'tileGrid' }>;
export type StoredTile = NonNullable<TileGrid['tiles']>[number];

/** Uploads are kept by their id: where they are served from can change. */
export const shownPicture = <P extends { src: string }>(picture: P): P => {
  const mediaId = mediaIdOf(picture.src);
  return mediaId
    ? { ...picture, src: photoUrl({ mediaId, src: null }) }
    : picture;
};

const tilesOf = ({ tiles, categories = [] }: TileGrid): StoredTile[] =>
  tiles ?? categories.map((category) => ({ category }));

const shownTiles = (catalog: Catalog, grid: TileGrid, now: Date) =>
  tilesOf(grid).flatMap((tile) =>
    'category' in tile
      ? categoryTile(catalog, tile.category, now)
      : [{ ...tile, image: shownPicture(tile.image) }],
  );

/** A section with its tiles and pictures as a page needs them. */
function shown(catalog: Catalog, section: Section, now: Date) {
  const { id: _id, hidden: _hidden, ...rest } = section;
  switch (rest.type) {
    case 'heroBanner':
    case 'promoBanner':
      return {
        ...rest,
        desktopImage: shownPicture(rest.desktopImage),
        mobileImage: shownPicture(rest.mobileImage),
      };
    case 'tileGrid': {
      const { categories: _categories, ...grid } = rest;
      return { ...grid, tiles: shownTiles(catalog, rest, now) };
    }
    default:
      return rest;
  }
}

/** For the shop: without what is hidden. */
export const shopSections = (
  catalog: Catalog,
  sections: Section[],
  now: Date,
) =>
  sections
    .filter(({ hidden }) => !hidden)
    .map((section) => shown(catalog, section, now));

/** For staff: all of them, each with an id. */
export const adminSections = (
  catalog: Catalog,
  sections: Section[],
  now: Date,
) =>
  sections.map((section, index) => ({
    id: section.id ?? `section-${index + 1}`,
    hidden: section.hidden ?? false,
    ...shown(catalog, section, now),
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

export const picturesIn = (sections: Section[]): Picture[] =>
  sections.flatMap((section) => {
    if (section.type === 'heroBanner' || section.type === 'promoBanner')
      return [section.desktopImage, section.mobileImage];
    if (section.type !== 'tileGrid') return [];
    return tilesOf(section).flatMap((tile) =>
      'image' in tile ? [tile.image] : [],
    );
  });
