import { Injectable } from '@nestjs/common';
import {
  badChoice,
  notFound,
  StoreError,
} from '../../core/store-api/store-error.js';
import type { Category, Prisma } from '../../generated/prisma/client.js';
import { CatalogStore } from '../catalog/catalog.store.js';
import type { Catalog } from '../catalog/catalog.types.js';
import { childrenOf } from '../catalog/category-tree.js';
import {
  audienceOf,
  categoriesOf,
  photoUrl,
} from '../catalog/product-facts.js';
import { choices } from '../catalog/shop-options.js';
import { recordMediaUse } from '../media/media-use.js';
import {
  AuditService,
  changedFields,
  type Actor,
} from '../staff/audit.service.js';
import { categoryLabel } from './admin-product-views.js';
import { uploadsOf } from './product-photos.js';
import type {
  CategoryCreate,
  CategoryMove,
  CategoryUpdate,
} from './category.schemas.js';

const categoryNotFound = () => notFound('This category does not exist.');
const slugTaken = () =>
  new StoreError(
    409,
    'SLUG_TAKEN',
    'Another category already uses this web address.',
  );

const AUDITED = [
  'path',
  'name',
  'description',
  'seoTitle',
  'seoDescription',
  'hidden',
  'imageMediaId',
  'imageAlt',
] as const;

const asEntity = ({ path, name }: Category) => ({
  type: 'category',
  id: path,
  label: name,
});

const slugOf = (path: string) => path.split('/').at(-1) ?? path;

type Tree = Pick<Catalog, 'categoryByPath'>;

/**
 * `full`: a shop category under a group, which staff may add, rename, move, hide and delete.
 * `text`: audiences, groups, age groups and collections; only their text, as the shop counts on
 * their paths.
 */
const scopeOf = ({ categoryByPath }: Tree, category: Category) =>
  category.kind === 'category' &&
  category.parentPath &&
  categoryByPath.get(category.parentPath)?.kind === 'group'
    ? ('full' as const)
    : ('text' as const);

function toRow(catalog: Catalog, category: Category) {
  const scope = scopeOf(catalog, category);
  // Drafts and archived products count too.
  const productCount = catalog.all.filter((product) =>
    categoriesOf(product).includes(category.path),
  ).length;
  return {
    id: category.path,
    kind: category.kind,
    parentId: category.parentPath,
    hidden: category.hidden,
    scope,
    productCount,
    deletable:
      scope === 'full' &&
      productCount === 0 &&
      childrenOf(catalog, category.path).length === 0,
    name: category.name,
    seoTitle: category.seoTitle ?? '',
  };
}

const imageOf = ({
  imageMediaId,
  imageAlt,
  imageWidth,
  imageHeight,
}: Category) =>
  imageMediaId
    ? {
        mediaId: imageMediaId,
        alt: imageAlt ?? '',
        url: photoUrl({ mediaId: imageMediaId, src: null }),
        width: imageWidth ?? 0,
        height: imageHeight ?? 0,
      }
    : null;

const toDetail = (catalog: Catalog, category: Category) => ({
  ...toRow(catalog, category),
  slug: slugOf(category.path),
  description: category.description,
  seoDescription: category.seoDescription ?? '',
  image: imageOf(category),
  sizeSet: category.sizeSet,
  version: category.version,
  formerPaths: category.formerPaths,
});

/** The category tree in the staff console. */
@Injectable()
export class AdminCategoriesService {
  constructor(
    private readonly store: CatalogStore,
    private readonly audit: AuditService,
  ) {}

  /** The tree as rows, and what a new category can be put under. */
  async list() {
    const catalog = await this.store.read();
    const rows = (parent: string | null, depth: number): object[] =>
      childrenOf(catalog, parent).flatMap((category) => [
        { ...toRow(catalog, category), depth },
        ...rows(category.path, depth + 1),
      ]);
    return {
      items: rows(null, 0),
      groups: catalog.categories
        .filter((category) => category.kind === 'group')
        .map(({ path }) => ({
          value: path,
          label: categoryLabel(catalog, path),
        })),
      sizeSets: choices(catalog.options.sizeSets).map(({ id }) => id),
    };
  }

  async detail(path: string) {
    const catalog = await this.store.read();
    const category = catalog.categoryByPath.get(path);
    if (!category) throw categoryNotFound();
    return toDetail(catalog, category);
  }

  /** Added last in its group, and hidden from the menu until staff show it. */
  async create(
    { parentId, slug, sizeSet, ...text }: CategoryCreate,
    actor: Actor,
  ) {
    const path = `${audienceOf(parentId)}/${slug}`;
    await this.store.write(async (tx) => {
      const { categories, categoryByPath } = await readTree(tx);
      if (categoryByPath.get(parentId)?.kind !== 'group')
        throw badChoice('parentId');
      if (
        !(await tx.sizeSet.findFirst({ where: { id: sizeSet, hidden: false } }))
      )
        throw badChoice('sizeSet');
      if (isPathTaken(categories, path)) throw slugTaken();
      const last =
        categories.findLast((c) => c.parentPath === parentId) ??
        categories.at(-1);
      const position = (last?.position ?? 0) + 1;
      await tx.category.updateMany({
        where: { position: { gte: position } },
        data: { position: { increment: 1 } },
      });
      const created = await tx.category.create({
        data: {
          ...toColumns(text),
          ...(await imageColumns(tx, text.image)),
          path,
          kind: 'category',
          parentPath: parentId,
          sizeSet,
          hidden: true,
          position,
        },
      });
      await recordImage(tx, created);
      await this.audit.write(tx, actor, {
        action: 'created',
        entity: asEntity(created),
      });
    });
    return this.detail(path);
  }

  /** A new slug moves the category: its products go along and the old path redirects. */
  async update(
    path: string,
    { slug, hidden, version, ...text }: CategoryUpdate,
    actor: Actor,
  ) {
    const newPath = [...path.split('/').slice(0, -1), slug].join('/');
    await this.store.write(async (tx) => {
      const tree = await readTree(tx);
      const before = tree.categoryByPath.get(path);
      if (!before) throw categoryNotFound();
      if (before.version !== version)
        throw new StoreError(
          409,
          'VERSION_CONFLICT',
          'This category was changed by someone else.',
        );
      if (scopeOf(tree, before) === 'text') {
        if (newPath !== path) throw badChoice('slug');
        if (hidden !== before.hidden) throw badChoice('hidden');
      }
      // Its own earlier path is free for it to go back to.
      const others = tree.categories.filter((c) => c !== before);
      if (newPath !== path && isPathTaken(others, newPath)) throw slugTaken();
      const after = await tx.category.update({
        where: { path },
        data: {
          ...toColumns(text),
          ...(await imageColumns(tx, text.image, before)),
          path: newPath,
          hidden,
          version: { increment: 1 },
          ...(newPath !== path && {
            formerPaths: [
              ...before.formerPaths.filter((former) => former !== newPath),
              path,
            ],
          }),
        },
      });
      if (newPath !== path) await recordImage(tx, { path, imageMediaId: null });
      await recordImage(tx, after);
      await this.audit.write(tx, actor, {
        action: 'updated',
        entity: asEntity(after),
        changes: changedFields(AUDITED, before, after),
      });
    });
    return this.detail(newPath);
  }

  /** Swaps a category with its neighbour in the same group; at the edge nothing happens. */
  async move({ id, direction }: CategoryMove, actor: Actor): Promise<void> {
    await this.store.write(async (tx) => {
      const tree = await readTree(tx);
      const category = tree.categoryByPath.get(id);
      if (!category) throw categoryNotFound();
      if (scopeOf(tree, category) !== 'full') throw badChoice('id');
      const siblings = tree.categories.filter(
        (c) => c.parentPath === category.parentPath,
      );
      const at = siblings.indexOf(category);
      const neighbour = siblings[direction === 'up' ? at - 1 : at + 1];
      if (!neighbour) return;
      await tx.category.update({
        where: { path: id },
        data: { position: neighbour.position },
      });
      await tx.category.update({
        where: { path: neighbour.path },
        data: { position: category.position },
      });
      await this.audit.write(tx, actor, {
        action: 'updated',
        entity: asEntity(category),
        changes: [{ field: 'order', before: null, after: direction }],
      });
    });
  }

  async remove(path: string, actor: Actor): Promise<void> {
    await this.store.write(async (tx) => {
      const tree = await readTree(tx);
      const category = tree.categoryByPath.get(path);
      if (!category) throw categoryNotFound();
      const products = await tx.product.count({
        where: { OR: [{ categoryPath: path }, { ageGroupPath: path }] },
      });
      if (
        scopeOf(tree, category) !== 'full' ||
        products > 0 ||
        tree.categories.some((c) => c.parentPath === path)
      )
        throw new StoreError(
          409,
          'NOT_EMPTY',
          'Only an empty category can be deleted. Move its products first.',
        );
      await tx.category.delete({ where: { path } });
      await recordImage(tx, { path, imageMediaId: null });
      await this.audit.write(tx, actor, {
        action: 'deleted',
        entity: asEntity(category),
      });
    });
  }
}

const toColumns = (
  text: Pick<
    CategoryUpdate,
    'name' | 'description' | 'seoTitle' | 'seoDescription'
  >,
) => ({
  name: text.name,
  description: text.description,
  seoTitle: text.seoTitle || null,
  seoDescription: text.seoDescription || null,
});

/** Undefined: it keeps the picture it has. Null: it has none any more. */
async function imageColumns(
  tx: Prisma.TransactionClient,
  image: CategoryUpdate['image'],
  before?: Category,
) {
  if (image === undefined) return {};
  if (image === null)
    return {
      imageMediaId: null,
      imageAlt: null,
      imageWidth: null,
      imageHeight: null,
    };
  const { mediaId, alt } = image;
  if (before?.imageMediaId === mediaId) return { imageAlt: alt };
  const [file] = await uploadsOf(tx, [mediaId]);
  if (!file) throw badChoice('image');
  return {
    imageMediaId: mediaId,
    imageAlt: alt,
    imageWidth: file.width,
    imageHeight: file.height,
  };
}

const recordImage = (
  tx: Prisma.TransactionClient,
  { path, imageMediaId }: Pick<Category, 'path' | 'imageMediaId'>,
) =>
  recordMediaUse(
    tx,
    { entityType: 'category', entityId: path, field: 'image' },
    imageMediaId ? [imageMediaId] : [],
  );

async function readTree(tx: Prisma.TransactionClient) {
  const categories = await tx.category.findMany({
    orderBy: [{ position: 'asc' }, { path: 'asc' }],
  });
  return {
    categories,
    categoryByPath: new Map(categories.map((c) => [c.path, c])),
  };
}

/** A category has this path, or had it (it redirects there). */
const isPathTaken = (categories: Category[], path: string) =>
  categories.some((c) => c.path === path || c.formerPaths.includes(path));
