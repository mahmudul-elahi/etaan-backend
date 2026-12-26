import { Injectable } from '@nestjs/common';
import { oneAtATime } from '../../core/database/one-at-a-time.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import {
  badChoice,
  conflict,
  notFound,
  refused,
  versionConflict,
} from '../../core/store-api/store-error.js';
import { Prisma, type MenuPart } from '../../generated/prisma/client.js';
import { CatalogStore } from '../catalog/catalog.store.js';
import type { Catalog } from '../catalog/catalog.types.js';
import {
  AuditService,
  changedFields,
  type Actor,
} from '../staff/audit.service.js';
import type { MenuInput } from './content-admin.schemas.js';
import { FIXED_SLUGS } from './fixed-pages.js';
import { linkExists } from './links.js';
import {
  automaticPart,
  MENU_PARTS,
  menuValueSchema,
  navigationOf,
  type MenuPartId,
  type MenuValue,
} from './menu.js';
import { ShopSettingsService } from './shop-settings.service.js';

type Tx = Prisma.TransactionClient;

const FOOTER_COLUMNS = 2;

/** The menu and the footer: from the category tree, until staff arrange a part themselves. */
@Injectable()
export class MenuService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogStore,
    private readonly settings: ShopSettingsService,
    private readonly audit: AuditService,
  ) {}

  /** As the shop shows it. */
  async navigation() {
    const [catalog, settings, rows, pages] = await Promise.all([
      this.catalog.read(),
      this.settings.find('menu'),
      this.prisma.menuPart.findMany(),
      pageSlugs(this.prisma),
    ]);
    return navigationOf(
      catalog,
      (part) =>
        savedValue(rows.find(({ id }) => id === part)) ??
        automaticPart(catalog, settings, part),
      (href) => linkExists(catalog, pages, href),
      new Date(),
    );
  }

  async all() {
    const [catalog, settings, rows] = await Promise.all([
      this.catalog.read(),
      this.settings.find('menu'),
      this.prisma.menuPart.findMany(),
    ]);
    return {
      parts: MENU_PARTS.map((part) =>
        toAnswer(
          part,
          rows.find(({ id }) => id === part),
          automaticPart(catalog, settings, part),
        ),
      ),
    };
  }

  save(partName: string, { version, ...value }: MenuInput, actor: Actor) {
    const part = partNamed(partName);
    assertShape(part, value);
    return this.change(part, version, actor, async (tx, catalog, row) => {
      const links = [
        ...value.top,
        ...value.sale,
        ...value.columns.flatMap((column) => column.links),
      ];
      // A hidden page counts: its link can wait for it, and the shop leaves it out until then.
      const pages = await tx.contentPage.findMany({
        where: { deletedAt: null },
        select: { slug: true },
      });
      const slugs = [...FIXED_SLUGS, ...pages.map(({ slug }) => slug)];
      const unknown = links.find(
        ({ href }) => !linkExists(catalog, slugs, href),
      );
      if (unknown)
        throw refused('UNKNOWN_LINK', 'This link leads nowhere.', {
          href: unknown.href,
        });
      return { value, previous: row?.value ?? null };
    });
  }

  /** What it was before the last save. Asked again, it goes forward: nothing gets lost. */
  back(partName: string, version: number, actor: Actor) {
    const part = partNamed(partName);
    return this.change(part, version, actor, (_tx, _catalog, row) => {
      if (!row?.hasPrevious)
        throw conflict('NO_PREVIOUS', 'There is nothing to go back to.');
      return Promise.resolve({ value: row.previous, previous: row.value });
    });
  }

  private async change(
    part: MenuPartId,
    version: number,
    actor: Actor,
    next: (
      tx: Tx,
      catalog: Catalog,
      row: MenuPart | null,
    ) => Promise<{ value: unknown; previous: unknown }>,
  ) {
    const [catalog, settings] = await Promise.all([
      this.catalog.read(),
      this.settings.find('menu'),
    ]);
    const automatic = automaticPart(catalog, settings, part);
    return this.prisma.$transaction(async (tx) => {
      await oneAtATime(tx, 'menu');
      const before = await tx.menuPart.findUnique({ where: { id: part } });
      if ((before?.version ?? 1) !== version) throw versionConflict('menu');
      const { value, previous } = await next(tx, catalog, before);
      const data = {
        value: asJson(value),
        previous: asJson(previous),
        hasPrevious: true,
        version: version + 1,
      };
      const after = await tx.menuPart.upsert({
        where: { id: part },
        create: { id: part, ...data },
        update: data,
      });
      const shown = (menu: MenuValue) => ({
        label: menu.label,
        top: menu.top.map(shownLink),
        columns: menu.columns.map(
          ({ title, hidden, links }) =>
            `${title}${hidden ? ' (hidden)' : ''}: ${links.map(shownLink).join(', ')}`,
        ),
        sale: menu.sale.map(shownLink),
      });
      await this.audit.write(tx, actor, {
        action: 'updated',
        entity: { type: 'content', id: `menu-${part}`, label: `menu ${part}` },
        changes: changedFields(
          ['label', 'top', 'columns', 'sale'],
          shown(savedValue(before) ?? automatic),
          shown(savedValue(after) ?? automatic),
        ),
      });
      return toAnswer(part, after, automatic);
    });
  }
}

const shownLink = ({ label, hidden }: MenuValue['top'][number]) =>
  hidden ? `${label} (hidden)` : label;

const asJson = (value: unknown) =>
  value === null ? Prisma.DbNull : (value as Prisma.InputJsonValue);

/** Null: it follows the category tree. */
function savedValue(row: MenuPart | null | undefined): MenuValue | null {
  const parsed = menuValueSchema.safeParse(row?.value);
  return parsed.success ? parsed.data : null;
}

const toAnswer = (
  id: MenuPartId,
  row: MenuPart | undefined,
  automatic: MenuValue,
) => ({
  id,
  version: row?.version ?? 1,
  hasPrevious: row?.hasPrevious ?? false,
  ...(savedValue(row) ?? automatic),
});

function partNamed(name: string): MenuPartId {
  const part = MENU_PARTS.find((id) => id === name);
  if (!part) throw notFound('The menu has no such part.');
  return part;
}

function assertShape(part: MenuPartId, value: MenuValue): void {
  if (part !== 'footer') {
    if (!value.label) throw badChoice('label');
    return;
  }
  if (value.columns.length > FOOTER_COLUMNS) throw badChoice('columns');
  if (value.top.length > 0) throw badChoice('top');
  if (value.sale.length > 0) throw badChoice('sale');
}

/** Pages a visitor can open. */
async function pageSlugs(db: Tx): Promise<string[]> {
  const own = await db.contentPage.findMany({
    where: { deletedAt: null, hidden: false },
    select: { slug: true },
  });
  return [...FIXED_SLUGS, ...own.map(({ slug }) => slug)];
}
