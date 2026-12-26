import { Injectable } from '@nestjs/common';
import {
  badChoice,
  notFound,
  versionConflict,
} from '../../core/store-api/store-error.js';
import { CatalogStore } from '../catalog/catalog.store.js';
import type { Catalog, CatalogProduct } from '../catalog/catalog.types.js';
import { productsIn } from '../catalog/category-tree.js';
import { coverOf, money } from '../catalog/product-facts.js';
import { AuditService, type Actor } from '../staff/audit.service.js';
import { categoryLabel } from './admin-product-views.js';
import { asEntity, load } from './product-editor.service.js';
import type { Arrange } from './product.schemas.js';

/** A product as lists of chosen products show it. */
export const toPicked = (product: CatalogProduct) => ({
  id: product.id,
  name: product.name,
  price: money(product.price),
  image: coverOf(product).main ?? null,
});

const categoryNotFound = () => notFound('This category does not exist.');

/** Products in front of a category, and what a product costs the shop. */
@Injectable()
export class ProductToolsService {
  constructor(
    private readonly store: CatalogStore,
    private readonly audit: AuditService,
  ) {}

  async arranged(path: string) {
    return toArrange(await this.store.read(), path);
  }

  async arrange(
    { category: path, version, productIds }: Arrange,
    actor: Actor,
  ) {
    const catalog = await this.store.read();
    const category = catalog.categoryByPath.get(path);
    if (!category) throw categoryNotFound();
    const shown = productsIn(catalog, category, new Date());
    const names = productIds.map((id) => {
      const product = shown.find((entry) => entry.id === id);
      if (!product) throw badChoice('productIds');
      return product.name;
    });
    await this.store.write(async (tx) => {
      const before = await tx.category.findUnique({ where: { path } });
      if (!before) throw categoryNotFound();
      if (before.frontVersion !== version) throw versionConflict('order');
      await tx.category.update({
        where: { path },
        data: { frontProducts: productIds, frontVersion: version + 1 },
      });
      await this.audit.write(tx, actor, {
        action: 'updated',
        entity: { type: 'category', id: path, label: before.name },
        changes: [
          { field: 'productsInFront', before: null, after: names.join(', ') },
        ],
      });
    });
    return this.arranged(path);
  }

  async cost(id: string) {
    const { all } = await this.store.read();
    const product = all.find((entry) => entry.id === id);
    if (!product) throw notFound('This product does not exist.');
    return { cost: product.cost };
  }

  /** The log says that it changed, not to what: more people read it than may see costs. */
  setCost(id: string, cost: number | null, actor: Actor) {
    return this.store.write(async (tx) => {
      const product = await load(tx, id);
      if (product.cost !== cost) {
        await tx.product.update({ where: { id }, data: { cost } });
        await this.audit.write(tx, actor, {
          action: 'updated',
          entity: asEntity(product),
          changes: [{ field: 'cost', before: null, after: null }],
        });
      }
      return { cost };
    });
  }
}

/** Those that are no longer active, or no longer in it, are left out. */
function toArrange(catalog: Catalog, path: string) {
  const category = catalog.categoryByPath.get(path);
  if (!category) throw categoryNotFound();
  const shown = productsIn(catalog, category, new Date());
  return {
    category: { id: path, name: categoryLabel(catalog, path) },
    version: category.frontVersion,
    products: category.frontProducts.flatMap((id) =>
      shown.filter((product) => product.id === id).map(toPicked),
    ),
  };
}
