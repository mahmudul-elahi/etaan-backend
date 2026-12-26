import { Injectable } from '@nestjs/common';
import { oneAtATime } from '../../core/database/one-at-a-time.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { newId } from '../../core/store-api/new-id.js';
import {
  badChoice,
  versionConflict,
} from '../../core/store-api/store-error.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { CatalogStore } from '../catalog/catalog.store.js';
import type { Catalog } from '../catalog/catalog.types.js';
import { categoryTile } from '../catalog/category-tree.js';
import { mediaIdOf } from '../catalog/product-facts.js';
import { toFileId } from '../media/media-id.js';
import { recordMediaUse } from '../media/media-use.js';
import {
  AuditService,
  changedFields,
  type Actor,
} from '../staff/audit.service.js';
import { readSetting, writeSetting } from './admin-settings.service.js';
import type { AnnouncementInput, HomeInput } from './content-admin.schemas.js';
import type { Section } from './content.schemas.js';
import {
  adminSections,
  categoriesIn,
  collectionsIn,
  picturesIn,
  type Picture,
  type StoredTile,
} from './home-sections.js';

type Tx = Prisma.TransactionClient;
type InputTile = Extract<
  HomeInput['sections'][number],
  { type: 'tileGrid' }
>['tiles'][number];

const entity = (id: string) => ({ type: 'content', id, label: id });

/** The home page and the announcement bar as staff edit them. */
@Injectable()
export class HomeEditorService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogStore,
    private readonly audit: AuditService,
  ) {}

  async home() {
    const [catalog, { value, version }] = await Promise.all([
      this.catalog.read(),
      readSetting(this.prisma, 'home'),
    ]);
    return { version, sections: adminSections(catalog, value, new Date()) };
  }

  /** The whole page, in its new order. */
  async saveHome({ version, sections }: HomeInput, actor: Actor) {
    const catalog = await this.catalog.read();
    await this.prisma.$transaction(async (tx) => {
      // The same turn as switching off or deleting a collection the page shows.
      await oneAtATime(tx, 'collections');
      await oneAtATime(tx, 'settings');
      const before = await readSetting(tx, 'home');
      if (before.version !== version) throw versionConflict('home page');
      const after = await this.toStored(tx, catalog, sections);
      await writeSetting(tx, 'home', after, version);
      await recordMediaUse(
        tx,
        { entityType: 'content', entityId: 'home', field: 'home' },
        picturesIn(after).flatMap(({ src }) => mediaIdOf(src) ?? []),
      );
      const summary = (list: Section[]) => ({
        sections: list.map((section) => {
          const title = 'title' in section ? ` ${section.title}` : '';
          return `${section.type}${title}${section.hidden ? ' (hidden)' : ''}`;
        }),
      });
      await this.audit.write(tx, actor, {
        action: 'updated',
        entity: entity('home'),
        changes: changedFields(
          ['sections'],
          summary(before.value),
          summary(after),
        ),
      });
    });
    return this.home();
  }

  async announcement() {
    const { value, version } = await readSetting(this.prisma, 'announcement');
    return { version, messages: value.messages, href: value.href ?? null };
  }

  async saveAnnouncement(
    { version, messages, href }: AnnouncementInput,
    actor: Actor,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await oneAtATime(tx, 'settings');
      const before = await readSetting(tx, 'announcement');
      if (before.version !== version) throw versionConflict('announcement');
      await writeSetting(
        tx,
        'announcement',
        { messages, ...(href && { href }) },
        version,
      );
      await this.audit.write(tx, actor, {
        action: 'updated',
        entity: entity('announcement'),
        changes: changedFields(
          ['messages', 'href'],
          {
            messages: before.value.messages,
            href: before.value.href ?? null,
          },
          { messages, href },
        ),
      });
    });
    return this.announcement();
  }

  private async toStored(
    tx: Tx,
    catalog: Catalog,
    input: HomeInput['sections'],
  ): Promise<Section[]> {
    const now = new Date();
    const sections = input.map(({ id, ...section }): Section => {
      const base = { ...section, id: id ?? newId('sec') };
      return base.type === 'tileGrid'
        ? {
            ...base,
            tiles: base.tiles.map((tile) => asStored(catalog, tile, now)),
          }
        : base;
    });
    if (
      categoriesIn(sections).some((path) => !catalog.categoryByPath.has(path))
    )
      throw badChoice('sections');
    const wanted = [...new Set(collectionsIn(sections))];
    const found = await tx.collection.count({
      where: { id: { in: wanted }, deletedAt: null },
    });
    if (found !== wanted.length) throw badChoice('sections');
    await usePictures(tx, picturesIn(sections));
    return sections;
  }
}

/** A tile that is what its category shows by itself keeps following the category. */
function asStored(catalog: Catalog, tile: InputTile, now: Date): StoredTile {
  const path = tile.href.startsWith('/c/') ? tile.href.slice(3) : null;
  const [automatic] = path ? categoryTile(catalog, path, now) : [];
  return path &&
    automatic?.title === tile.title &&
    automatic.image.src === tile.image.src
    ? { category: path }
    : tile;
}

/**
 * Pictures are uploads of ours, or ones the storefront ships ("/mock/…"): never from elsewhere.
 * An upload is kept by its id, with the size it really has.
 */
async function usePictures(tx: Tx, pictures: Picture[]): Promise<void> {
  const uploads = pictures.map(({ src }) => mediaIdOf(src));
  const files = await tx.mediaFile.findMany({
    where: {
      id: { in: uploads.flatMap((id) => (id ? (toFileId(id) ?? []) : [])) },
      kind: 'IMAGE',
      status: 'READY',
    },
    select: { id: true, width: true, height: true },
  });
  pictures.forEach((picture, index) => {
    const mediaId = uploads[index];
    if (!mediaId) {
      if (
        !/^\/(?!media\/)[\w./-]+$/.test(picture.src) ||
        picture.src.includes('//')
      )
        throw badChoice('sections');
      return;
    }
    const file = files.find(({ id }) => id === toFileId(mediaId));
    if (!file?.width || !file.height) throw badChoice('sections');
    picture.src = `/media/${mediaId}`;
    picture.width = file.width;
    picture.height = file.height;
  });
}
