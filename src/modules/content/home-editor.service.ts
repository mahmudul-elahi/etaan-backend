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
import { recordMediaUse } from '../media/media-use.js';
import {
  AuditService,
  changedFields,
  type Actor,
} from '../staff/audit.service.js';
import { recordVideoUse, videosById } from '../videos/video-use.js';
import { readSetting, writeSetting } from './admin-settings.service.js';
import type { AnnouncementInput, HomeInput } from './content-admin.schemas.js';
import type { Section } from './content.schemas.js';
import {
  adminSections,
  categoriesIn,
  collectionsIn,
  idOf,
  isBanner,
  picturesIn,
  videosIn,
  type StoredTile,
} from './home-sections.js';
import { mediaIdsOf, usePictures } from './pictures.js';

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
    const videos = await videosById(this.prisma, videosIn(value));
    return {
      version,
      sections: adminSections(catalog, value, videos, new Date()),
    };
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
      const after = await this.toStored(tx, catalog, sections, before.value);
      await writeSetting(tx, 'home', after, version);
      await recordMediaUse(
        tx,
        { entityType: 'content', entityId: 'home', field: 'home' },
        mediaIdsOf(picturesIn(after)),
      );
      // One that was deleted this moment.
      if (!(await recordVideoUse(tx, videosIn(after))))
        throw badChoice('sections');
      const summary = (list: Section[]) => ({
        sections: list.map((section) => {
          const title = 'title' in section ? ` ${section.title}` : '';
          const video = isBanner(section) && section.video ? ' (video)' : '';
          return `${section.type}${title}${video}${section.hidden ? ' (hidden)' : ''}`;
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
    before: Section[],
  ): Promise<Section[]> {
    const now = new Date();
    const videoBefore = new Map(
      before.map((section, index) => [
        idOf(section, index),
        isBanner(section) ? section.video : null,
      ]),
    );
    const sections = input.map(({ id, ...section }): Section => {
      const base = { ...section, id: id ?? newId('sec') };
      if (base.type === 'heroBanner' || base.type === 'promoBanner')
        return {
          ...base,
          video:
            base.video === undefined
              ? (videoBefore.get(base.id) ?? null)
              : base.video,
        };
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
    await usePictures(tx, picturesIn(sections), 'sections');
    await assertBannersWork(tx, sections);
    return sections;
  }
}

/** A banner has both pictures, or a video whose first pictures can stand in for them. */
async function assertBannersWork(tx: Tx, sections: Section[]) {
  const videos = await videosById(tx, videosIn(sections));
  for (const [index, section] of sections.entries()) {
    if (!isBanner(section)) continue;
    if (section.video) {
      if (!videos.has(section.video.videoId))
        throw badChoice(`sections.${index}.video`);
      continue;
    }
    for (const field of ['desktopImage', 'mobileImage'] as const)
      if (!section[field]) throw badChoice(`sections.${index}.${field}`);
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
