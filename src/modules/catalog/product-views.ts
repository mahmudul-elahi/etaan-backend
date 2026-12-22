import type { Catalog, PricedProduct } from './catalog.types.js';
import { breadcrumbsOf } from './category-tree.js';
import {
  categoriesOf,
  coverOf,
  imagesOf,
  money,
  noPhoto,
  productStock,
  skuId,
  stockLines,
  stockStatus,
  toImage,
} from './product-facts.js';
import { colourOf, labelled, sizeGuideIdOf } from './shop-options.js';

// Products as the shop gets them.

function badgesOf(catalog: Catalog, product: PricedProduct) {
  const badges: ('flash_sale' | 'sale' | 'new' | 'best_seller')[] = [];
  if (product.flashSaleId) badges.push('flash_sale');
  else if (product.currentCompareAt) badges.push('sale');
  if (catalog.newIds.has(product.id)) badges.push('new');
  if (catalog.bestSellerIds.has(product.id)) badges.push('best_seller');
  return badges;
}

/** A product in a list. */
export function toCard(catalog: Catalog, product: PricedProduct) {
  const { options } = catalog;
  const cover = coverOf(product);
  return {
    id: product.id,
    slug: product.slug,
    name: product.name,
    image: cover.main ?? toImage(noPhoto(product.name)),
    ...(cover.hover && { hoverImage: cover.hover }),
    price: money(product.currentPrice),
    ...(product.currentCompareAt && {
      compareAtPrice: money(product.currentCompareAt),
    }),
    badges: badgesOf(catalog, product),
    colours: product.colours.map((code) => colourOf(options, code)),
    availability: productStock(product),
    ...(product.fit && { fitLabel: labelled(options.fits, product.fit).label }),
  };
}

/** A product's page. Prices and stock are left out: they change more often (see toAvailability). */
export function toDetail(catalog: Catalog, product: PricedProduct) {
  const { options } = catalog;
  const category = catalog.categoryByPath.get(product.categoryPath);
  return {
    id: product.id,
    slug: product.slug,
    name: product.name,
    description: product.description,
    ...(product.seoTitle && { seoTitle: product.seoTitle }),
    ...(product.seoDescription && { seoDescription: product.seoDescription }),
    details: product.details,
    care: product.care,
    productType: labelled(options.productTypes, product.productType),
    ...(product.fit && { fit: labelled(options.fits, product.fit) }),
    ...(product.season && {
      season: labelled(options.seasons, product.season),
    }),
    ...(product.modelSize &&
      product.modelHeightCm && {
        modelInfo: {
          sizeWorn: product.modelSize,
          heightCm: product.modelHeightCm,
        },
      }),
    colours: product.colours.map((code) => {
      const images = imagesOf(product, code);
      return {
        ...colourOf(options, code),
        images: images.length > 0 ? images : [toImage(noPhoto(product.name))],
      };
    }),
    sizes: product.sizes.map((code) => ({ code, label: code })),
    skus: stockLines(product).map(({ colour, size }) => ({
      id: skuId(product.id, colour, size),
      colour,
      size,
    })),
    badges: badgesOf(catalog, product),
    sizeGuideId: sizeGuideIdOf(options, product),
    categoryPaths: categoriesOf(product).map((path) => path.split('/')),
    breadcrumbs: category ? breadcrumbsOf(catalog, category) : [],
  };
}

/** Price and stock of each colour and size. How many are left is only told when it is few. */
export const toAvailability = (product: PricedProduct) =>
  stockLines(product).map(({ colour, size, qty }) => {
    const status = stockStatus(qty, product.lowStockThreshold);
    return {
      skuId: skuId(product.id, colour, size),
      price: money(product.currentPrice),
      ...(product.currentCompareAt && {
        compareAtPrice: money(product.currentCompareAt),
      }),
      ...(product.flashSaleId && { flashSaleId: product.flashSaleId }),
      stock: status === 'low' ? { status, qty } : { status },
    };
  });
