import { Injectable } from '@nestjs/common';
import { pageOfAll } from '../../core/store-api/list-query.js';
import { notFound } from '../../core/store-api/store-error.js';
import { CatalogStore } from '../catalog/catalog.store.js';
import { stockToRefill } from '../catalog/product-facts.js';
import { choices } from '../catalog/shop-options.js';
import {
  categoryLabel,
  compareBy,
  matchesFilters,
  toAdminDetail,
  toAdminRow,
  toExportRow,
} from './admin-product-views.js';
import { isAgeGroup, sizeSetFor } from './product-choices.js';
import {
  MAX_EXPORT_ROWS,
  type AdminProductList,
  type ProductExport,
} from './product.schemas.js';

const toOptions = (
  options: { code: string; name: string; hidden: boolean }[],
) => choices(options).map(({ code, name }) => ({ value: code, label: name }));

/** What staff see of the products: every status. Changes are in ProductEditorService. */
@Injectable()
export class AdminProductsService {
  constructor(private readonly store: CatalogStore) {}

  async list({ page, pageSize, sort, ...filters }: AdminProductList) {
    const catalog = await this.store.read();
    const found = catalog.all
      .filter((product) => matchesFilters(product, filters))
      .sort(compareBy(sort));
    const { items, ...rest } = pageOfAll(found, { page, pageSize });
    return {
      items: items.map((product) => toAdminRow(catalog, product)),
      ...rest,
      // Over the whole catalogue, whatever the filters: each equals the total of the
      // list it links to (no filter, status=active, stock=low, stock=out).
      summary: {
        total: catalog.all.length,
        active: catalog.all.filter((p) => p.status === 'active').length,
        lowStock: catalog.all.filter((p) => stockToRefill(p) === 'low').length,
        outOfStock: catalog.all.filter((p) => stockToRefill(p) === 'out')
          .length,
      },
    };
  }

  async export({ ids, sort, ...filters }: ProductExport) {
    const catalog = await this.store.read();
    return {
      items: catalog.all
        .filter((product) =>
          ids ? ids.includes(product.id) : matchesFilters(product, filters),
        )
        .sort(compareBy(sort))
        .slice(0, MAX_EXPORT_ROWS)
        .map((product) => toExportRow(catalog, product)),
    };
  }

  async detail(id: string) {
    const { all } = await this.store.read();
    const product = all.find((entry) => entry.id === id);
    if (!product) throw notFound('This product does not exist.');
    return toAdminDetail(product);
  }

  /** What the filters and the editor offer. */
  async options() {
    const catalog = await this.store.read();
    const { options } = catalog;
    const categories = catalog.categories
      .filter((category) => category.kind === 'category')
      .map((category) => ({
        category,
        option: {
          value: category.path,
          label: categoryLabel(catalog, category.path),
        },
      }));
    return {
      categories: categories.map(({ option }) => option),
      // Where a product can live: categories that say which sizes it comes in.
      editorCategories: categories.flatMap(({ category, option }) => {
        const sizeSet = sizeSetFor(category, undefined);
        return sizeSet ? [{ ...option, sizeSet }] : [];
      }),
      ageGroups: categories
        .filter(({ category }) => isAgeGroup(category))
        .map(({ category, option }) => ({
          ...option,
          sizeSet: category.ageSizeSet,
        })),
      colours: choices(options.colours).map(({ code, name, swatch }) => ({
        value: code,
        label: name,
        swatch,
      })),
      sizeSets: Object.fromEntries(
        options.sizeSets.map(({ id, sizes }) => [id, sizes]),
      ),
      types: toOptions(options.productTypes),
      seasons: toOptions(options.seasons),
      fits: toOptions(options.fits),
    };
  }
}
