import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service.js';
import { notFound } from '../../core/store-api/store-error.js';
import { WithMeta } from '../../core/store-api/store-envelope.interceptor.js';
import type { ProductListQuery, SearchQuery } from './catalog.schemas.js';
import { CatalogStore } from './catalog.store.js';
import type { CatalogProduct } from './catalog.types.js';
import {
  breadcrumbsOf,
  categoryImage,
  childrenOf,
  hrefOf,
  inShopOrder,
  productsIn,
  toSummary,
} from './category-tree.js';
import {
  activeCollections,
  facetsOf,
  filterProducts,
  pageOf,
  searchProducts,
  sortProducts,
} from './listing.js';
import { measuredRows } from './size-guide.js';
import { audienceOf, priceAt } from './product-facts.js';
import { toAvailability, toCard, toDetail } from './product-views.js';

const MAX_RELATED = 12;
const MAX_SUGGESTED_PRODUCTS = 6;
const MAX_SUGGESTED_CATEGORIES = 5;

/** What shoppers see of the catalogue: active products only, at the price they have now. */
@Injectable()
export class CatalogService {
  constructor(
    private readonly store: CatalogStore,
    private readonly prisma: PrismaService,
  ) {}

  /** Audiences with what is under them, then the collections of the whole shop. */
  async tree() {
    const catalog = await this.store.read();
    return childrenOf(catalog, null).map((root) => ({
      ...toSummary(root),
      children: childrenOf(catalog, root.path).map((child) => ({
        ...toSummary(child),
        children: childrenOf(catalog, child.path).map(toSummary),
      })),
    }));
  }

  async category(path: string) {
    const catalog = await this.store.read();
    const category = catalog.categoryByPath.get(path);
    if (!category) throw notFound('Category not found.');
    return {
      category: {
        ...toSummary(category),
        description: category.description,
        image: categoryImage(category),
        ...(category.seoTitle && { seoTitle: category.seoTitle }),
        ...(category.seoDescription && {
          seoDescription: category.seoDescription,
        }),
      },
      breadcrumbs: breadcrumbsOf(catalog, category),
      children: childrenOf(catalog, path).map(toSummary),
      facets: facetsOf(
        catalog.options,
        productsIn(catalog, category, new Date()),
      ),
    };
  }

  async products({
    category: path,
    flashSale,
    collection: collectionId,
    ...filters
  }: ProductListQuery) {
    const catalog = await this.store.read();
    const now = new Date();
    const category = path ? catalog.categoryByPath.get(path) : undefined;
    if (path && !category) throw notFound('Category not found.');
    let listed = category
      ? inShopOrder(category, productsIn(catalog, category, now))
      : catalog.active.map((product) => priceAt(catalog, product, now));
    if (flashSale)
      listed = listed.filter((product) => product.flashSaleId === flashSale);
    if (collectionId) {
      const collection = catalog.collections.find(
        ({ id, active }) => id === collectionId && active,
      );
      listed = (collection?.productIds ?? []).flatMap(
        (id) => listed.find((product) => product.id === id) ?? [],
      );
    }
    const { items, pagination } = pageOf(
      sortProducts(filterProducts(listed, filters), filters.sort),
      filters.page,
      filters.pageSize,
    );
    return new WithMeta(
      items.map((product) => toCard(catalog, product)),
      { pagination },
    );
  }

  /** What the shop has a page for, /collections/<id>. */
  async collections() {
    return activeCollections(await this.store.read());
  }

  /** Every address, for the sitemap and redirects. */
  async productIndex() {
    const { active } = await this.store.read();
    return active.map((product) => ({
      slug: product.slug,
      updatedAt: product.updatedAt.toISOString(),
      ...(product.formerSlugs.length > 0 && {
        formerSlugs: product.formerSlugs,
      }),
    }));
  }

  /** Whether the shop has this page, /c/<path> or /p/<slug>; the new address when it has moved. */
  async pageAt(kind: string, path: string): Promise<boolean | string> {
    const { active, categories, categoryByPath } = await this.store.read();
    if (kind === 'c') {
      if (categoryByPath.has(path)) return true;
      const moved = categories.find((entry) =>
        entry.formerPaths.includes(path),
      );
      return moved ? `/c/${moved.path}` : false;
    }
    if (kind !== 'p') return false;
    if (active.some(({ slug }) => slug === path)) return true;
    const moved = active.find((entry) => entry.formerSlugs.includes(path));
    return moved ? `/p/${moved.slug}` : false;
  }

  async product(slug: string) {
    const { catalog, product } = await this.find(slug);
    return toDetail(catalog, priceAt(catalog, product, new Date()));
  }

  async availability(slug: string) {
    const { catalog, product } = await this.find(slug);
    return toAvailability(priceAt(catalog, product, new Date()));
  }

  /** Others of the same audience: those in its category first, best sellers before the rest. */
  async related(slug: string) {
    const { catalog, product } = await this.find(slug);
    const now = new Date();
    const elsewhere = (other: CatalogProduct) =>
      Number(other.categoryPath !== product.categoryPath);
    return catalog.active
      .filter(
        (other) =>
          other.id !== product.id &&
          audienceOf(other.categoryPath) === audienceOf(product.categoryPath),
      )
      .sort((a, b) => elsewhere(a) - elsewhere(b) || a.salesRank - b.salesRank)
      .slice(0, MAX_RELATED)
      .map((other) => toCard(catalog, priceAt(catalog, other, now)));
  }

  async sizeGuides() {
    const { options } = await this.store.read();
    return options.sizeGuides.map(({ id, title }) => ({ id, title }));
  }

  async sizeGuide(id: string) {
    const guide = await this.prisma.sizeGuide.findUnique({ where: { id } });
    const rows = guide && !guide.deletedAt && measuredRows(guide);
    if (!rows) throw notFound('Size guide not found.');
    return { id, title: guide.title, diagram: guide.diagram, ...rows };
  }

  async search({ q, ...filters }: SearchQuery) {
    const catalog = await this.store.read();
    const now = new Date();
    const found = searchProducts(catalog.active, q).map((product) =>
      priceAt(catalog, product, now),
    );
    const { items, pagination } = pageOf(
      sortProducts(filterProducts(found, filters), filters.sort),
      filters.page,
      filters.pageSize,
    );
    // The filters on offer are those of every match, not of what is left after filtering.
    return new WithMeta(
      items.map((product) => toCard(catalog, product)),
      { pagination, facets: facetsOf(catalog.options, found) },
    );
  }

  async suggest(q: string) {
    const catalog = await this.store.read();
    const now = new Date();
    const needle = q.toLocaleLowerCase();
    return {
      products: searchProducts(catalog.active, q)
        .slice(0, MAX_SUGGESTED_PRODUCTS)
        .map((product) => {
          const card = toCard(catalog, priceAt(catalog, product, now));
          const { id, slug, name, image, price, compareAtPrice } = card;
          return { id, slug, name, image, price, compareAtPrice };
        }),
      categories: catalog.categories
        .filter(
          (category) =>
            category.kind !== 'group' &&
            category.name.toLocaleLowerCase().includes(needle),
        )
        .slice(0, MAX_SUGGESTED_CATEGORIES)
        .map((category) => {
          // Three audiences have "Sale": the name of the audience tells them apart.
          const parent =
            category.parentPath &&
            catalog.categoryByPath.get(audienceOf(category.parentPath));
          return {
            name: category.name,
            href: hrefOf(category.path),
            ...(parent && { parentName: parent.name }),
          };
        }),
    };
  }

  private async find(slug: string) {
    const catalog = await this.store.read();
    const product = catalog.activeBySlug.get(slug);
    if (!product) throw notFound('Product not found.');
    return { catalog, product };
  }
}
