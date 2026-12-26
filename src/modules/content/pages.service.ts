import { Injectable } from '@nestjs/common';
import { oneAtATime } from '../../core/database/one-at-a-time.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { newId } from '../../core/store-api/new-id.js';
import {
  conflict,
  notFound,
  versionConflict,
} from '../../core/store-api/store-error.js';
import { Prisma, type ContentPage } from '../../generated/prisma/client.js';
import { freeCopyName, ItemKinds } from '../items/item-kinds.js';
import {
  AuditService,
  changedFields,
  type Actor,
} from '../staff/audit.service.js';
import type { PageCreate, PageInput } from './content-admin.schemas.js';
import { emptyPage, FIXED_SLUGS, isFixed } from './fixed-pages.js';
import { RESERVED_SLUGS } from './links.js';

type Tx = Prisma.TransactionClient;

const MAX_TITLE = 100;
const MAX_SLUG = 60;

const asEntity = ({ slug, title }: Pick<ContentPage, 'slug' | 'title'>) => ({
  type: 'content',
  id: slug,
  label: title,
});

const toAnswer = (page: ContentPage) => ({
  slug: page.slug,
  title: page.title,
  description: page.description,
  blocks: page.blocks,
  faq: page.faq ?? [],
  hidden: page.hidden,
  version: page.version,
  updatedAt: page.updatedAt.toISOString(),
});

const fixed = () => conflict('FIXED', 'The shop needs this page.');
const slugTaken = () =>
  conflict('SLUG_TAKEN', 'This web address is already used.');

/** Text pages: the seven every shop has, and those staff add. */
@Injectable()
export class PagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    kinds: ItemKinds,
  ) {
    kinds.register<ContentPage>({
      kind: 'pages',
      area: 'content',
      entityType: 'content',
      table: (tx) => tx.contentPage,
      nameOf: ({ title }) => title,
      whereId: (slug) => ({ slug }),
      idOf: ({ slug }) => slug,
      activeAs: (active) => ({ hidden: !active }),
      assertSwitchable: ({ slug }) => {
        if (isFixed(slug)) throw fixed();
      },
      copy: async (tx, page) =>
        tx.contentPage.create({
          data: {
            id: newId('pag'),
            slug: await freeCopySlug(tx, page.slug),
            title: await freeCopyName(
              page.title,
              MAX_TITLE,
              async (title) =>
                (await tx.contentPage.count({
                  where: { title, deletedAt: null },
                })) > 0,
            ),
            description: page.description,
            blocks: page.blocks as Prisma.InputJsonValue,
            faq: page.faq ?? Prisma.DbNull,
            hidden: true,
          },
        }),
      assertDeletable: (_tx, { slug }) => {
        if (isFixed(slug)) throw fixed();
        return Promise.resolve();
      },
      assertRestorable: async (tx, { slug }) => {
        if (await isTaken(tx, slug)) throw slugTaken();
      },
    });
  }

  async list() {
    const pages = await this.prisma.contentPage.findMany({
      where: { deletedAt: null },
      orderBy: [{ title: 'asc' }, { id: 'asc' }],
    });
    const toRow = (page: ContentPage) => ({
      slug: page.slug,
      title: page.title,
      fixed: isFixed(page.slug),
      hidden: page.hidden,
    });
    return {
      items: [
        ...FIXED_SLUGS.map((slug) =>
          toRow(pages.find((page) => page.slug === slug) ?? emptyPage(slug)),
        ),
        ...pages.filter(({ slug }) => !isFixed(slug)).map(toRow),
      ],
    };
  }

  async one(slug: string) {
    return toAnswer(await load(this.prisma, slug));
  }

  /** Hidden and without a text, until staff show it. */
  create({ title, slug }: PageCreate, actor: Actor) {
    return this.inTurn(async (tx) => {
      if (await isTaken(tx, slug)) throw slugTaken();
      const page = await tx.contentPage.create({
        data: {
          id: newId('pag'),
          slug,
          title,
          description: '',
          blocks: [],
          hidden: true,
        },
      });
      await this.audit.write(tx, actor, {
        action: 'created',
        entity: asEntity(page),
      });
      return toAnswer(page);
    });
  }

  save(slug: string, { version, ...input }: PageInput, actor: Actor) {
    return this.inTurn(async (tx) => {
      const before = await load(tx, slug);
      if (before.version !== version) throw versionConflict('page');
      const taken = new Set(
        [...input.blocks, ...(input.faq ?? [])].flatMap(
          ({ anchorId }) => anchorId ?? [],
        ),
      );
      const seen = new Set<string>();
      const anchored = <T extends { anchorId?: string }>(entry: T) => {
        let { anchorId } = entry;
        // Missing, or there twice after a paste: the first one keeps it.
        for (let n = 1; !anchorId || seen.has(anchorId); n += 1) {
          anchorId = `part-${n}`;
          if (taken.has(anchorId)) anchorId = undefined;
        }
        seen.add(anchorId);
        return { ...entry, anchorId };
      };
      const data = {
        title: input.title,
        description: input.description,
        blocks: input.blocks.map(anchored),
        faq: input.faq?.length ? input.faq.map(anchored) : Prisma.DbNull,
        version: version + 1,
        updatedAt: new Date(),
      };
      const after = await tx.contentPage.upsert({
        where: { id: before.id },
        create: { id: before.id, slug, ...data },
        update: data,
      });
      const shown = (page: ContentPage) => ({
        title: page.title,
        description: page.description,
        // Long texts: that they changed is enough.
        text: JSON.stringify([page.blocks, page.faq]),
      });
      const [was, is] = [shown(before), shown(after)];
      await this.audit.write(tx, actor, {
        action: 'updated',
        entity: asEntity(after),
        changes: [
          ...changedFields(['title', 'description'], was, is),
          ...(was.text === is.text
            ? []
            : [
                {
                  field: 'text',
                  before: `${was.text.length} characters`,
                  after: `${is.text.length} characters`,
                },
              ]),
        ],
      });
      return toAnswer(after);
    });
  }

  private inTurn<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await oneAtATime(tx, 'pages');
      return work(tx);
    });
  }
}

async function load(db: Tx, slug: string): Promise<ContentPage> {
  const page = await db.contentPage.findFirst({
    where: { slug, deletedAt: null },
  });
  if (page) return page;
  if (isFixed(slug)) return emptyPage(slug);
  throw notFound('This page does not exist.');
}

const isTaken = async (tx: Tx, slug: string) =>
  isFixed(slug) ||
  RESERVED_SLUGS.includes(slug) ||
  (await tx.contentPage.count({ where: { slug, deletedAt: null } })) > 0;

/** "about-copy", then "about-copy-2"… */
async function freeCopySlug(tx: Tx, slug: string): Promise<string> {
  for (let n = 1; ; n += 1) {
    const suffix = n === 1 ? '-copy' : `-copy-${n}`;
    const start = slug.slice(0, MAX_SLUG - suffix.length).replace(/-+$/, '');
    if (!(await isTaken(tx, `${start}${suffix}`))) return `${start}${suffix}`;
  }
}
