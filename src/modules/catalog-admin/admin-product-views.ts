import type { Catalog, CatalogProduct } from '../catalog/catalog.types.js';
import {
  audienceOf,
  categoriesOf,
  coverOf,
  money,
  photoUrl,
  stockLines,
  stockToRefill,
} from '../catalog/product-facts.js';
import type {
  AdminProductList,
  ProductListFilters,
} from './product.schemas.js';

// Products as the console gets them.

/** "Men · Shirts" */
export function categoryLabel(
  { categoryByPath }: Pick<Catalog, 'categoryByPath'>,
  path: string,
): string {
  const category = categoryByPath.get(path);
  if (!category) return path;
  const audience = categoryByPath.get(audienceOf(path));
  return audience && audience !== category
    ? `${audience.name} · ${category.name}`
    : category.name;
}

/** Only a draft nobody could ever have seen may be deleted; the rest is archived. */
export const isDeletable = (
  product: Pick<CatalogProduct, 'status' | 'everPublished'>,
) => product.status === 'draft' && !product.everPublished;

const barcodeOf = (
  { skus }: CatalogProduct,
  { colour, size }: { colour: string; size: string },
) =>
  skus.find((sku) => sku.colour === colour && sku.size === size)?.barcode ?? '';

/** Everything the editor shows. What it costs the shop has a call of its own. */
export const toAdminDetail = (product: CatalogProduct) => ({
  id: product.id,
  version: product.version,
  deletable: isDeletable(product),
  formerSlugs: product.formerSlugs,
  updatedAt: product.updatedAt.toISOString(),
  name: product.name,
  slug: product.slug,
  description: product.description,
  categoryId: product.categoryPath,
  ageGroup: product.ageGroupPath,
  productType: product.productType,
  fit: product.fit,
  season: product.season,
  status: product.status,
  colours: product.colours,
  sizes: product.sizes,
  price: product.price,
  compareAtPrice: product.compareAtPrice,
  seoTitle: product.seoTitle ?? '',
  seoDescription: product.seoDescription ?? '',
  details: product.details,
  care: product.care,
  modelInfo:
    product.modelSize && product.modelHeightCm
      ? { sizeWorn: product.modelSize, heightCm: product.modelHeightCm }
      : null,
  publishAt: product.publishAt?.toISOString() ?? null,
  lowStockThreshold: product.lowStockThreshold,
  stock: stockLines(product).map((line) => ({
    ...line,
    barcode: barcodeOf(product, line),
  })),
  photos: product.photos.map((photo) => ({
    mediaId: photo.mediaId,
    colour: photo.colour,
    alt: photo.alt,
    url: photoUrl(photo),
    width: photo.width,
    height: photo.height,
  })),
});

/** A row of the list. */
export const toAdminRow = (catalog: Catalog, product: CatalogProduct) => ({
  id: product.id,
  slug: product.slug,
  name: product.name,
  status: product.status,
  version: product.version,
  price: money(product.price),
  compareAtPrice: product.compareAtPrice ? money(product.compareAtPrice) : null,
  image: coverOf(product).main ?? null,
  category: {
    id: product.categoryPath,
    name: categoryLabel(catalog, product.categoryPath),
  },
  stock: stockToRefill(product),
  /** All its colours and sizes together. */
  stockQty: product.skus.reduce((sum, { qty }) => sum + qty, 0),
  skuCount: product.colours.length * product.sizes.length,
  updatedAt: product.updatedAt.toISOString(),
  publishAt: product.publishAt?.toISOString() ?? null,
  deletable: isDeletable(product),
});

/** A row of the CSV export. */
export function toExportRow(catalog: Catalog, product: CatalogProduct) {
  const {
    image: _image,
    skuCount: _skuCount,
    deletable: _deletable,
    version: _version,
    publishAt: _publishAt,
    ...row
  } = toAdminRow(catalog, product);
  return {
    ...row,
    type: product.productType,
    fit: product.fit ?? '',
    season: product.season ?? '',
    colours: product.colours,
    sizes: product.sizes,
  };
}

/** The list's filters; the text is looked for in the name and the address. */
export function matchesFilters(
  product: CatalogProduct,
  filters: ProductListFilters,
): boolean {
  const needle = filters.q?.toLocaleLowerCase();
  return (
    (!needle ||
      product.name.toLocaleLowerCase().includes(needle) ||
      product.slug.includes(needle)) &&
    (!filters.status || product.status === filters.status) &&
    (!filters.category || categoriesOf(product).includes(filters.category)) &&
    (!filters.type || product.productType === filters.type) &&
    (!filters.season || product.season === filters.season) &&
    (!filters.fit || product.fit === filters.fit) &&
    (!filters.stock || stockToRefill(product) === filters.stock)
  );
}

export function compareBy(sort: AdminProductList['sort']) {
  const direction = sort.startsWith('-') ? -1 : 1;
  const field = sort.replace('-', '');
  return (a: CatalogProduct, b: CatalogProduct) => {
    if (field === 'price') return (a.price - b.price) * direction;
    if (field === 'name') return a.name.localeCompare(b.name) * direction;
    return (a.updatedAt.getTime() - b.updatedAt.getTime()) * direction;
  };
}
