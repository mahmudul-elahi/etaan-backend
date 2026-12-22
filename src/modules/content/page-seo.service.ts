import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service.js';
import { isUniqueViolation } from '../../core/database/unique-violation.js';
import { notFound, versionConflict } from '../../core/store-api/store-error.js';
import type { PageSeo } from '../../generated/prisma/client.js';
import {
  AuditService,
  changedFields,
  type Actor,
} from '../staff/audit.service.js';
import { StorefrontCacheService } from '../storefront-cache/storefront-cache.service.js';
import { PAGE_SEO_TAG } from '../storefront-cache/storefront-cache.js';
import {
  SEO_PAGES,
  type PageSeoInput,
  type SeoPage,
} from './content.schemas.js';

const typeOf = (id: SeoPage) => (id === 'home' ? 'home' : 'page');

/** A page nobody changed yet has no row: empty texts, version 1. */
const toAnswer = (id: SeoPage, saved?: PageSeo | null) => ({
  type: typeOf(id),
  id,
  title: saved?.title ?? '',
  description: saved?.description ?? '',
  version: saved?.version ?? 1,
  updatedAt: saved?.updatedAt.toISOString() ?? null,
});

/** Search titles and descriptions of the home page, the text pages and the size guide. */
@Injectable()
export class PageSeoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storefront: StorefrontCacheService,
  ) {}

  /** What the shop uses: only the pages with a text of their own. */
  async published() {
    const saved = await this.prisma.pageSeo.findMany();
    return {
      pages: Object.fromEntries(
        SEO_PAGES.flatMap((id) => {
          const page = saved.find((row) => row.id === id);
          if (!page?.title && !page?.description) return [];
          const { title, description } = page;
          return [[id, { title, description }]];
        }),
      ),
    };
  }

  async list() {
    const saved = await this.prisma.pageSeo.findMany();
    return {
      items: SEO_PAGES.map((id) =>
        toAnswer(
          id,
          saved.find((row) => row.id === id),
        ),
      ),
    };
  }

  async get(type: string, id: string) {
    const page = pageNamed(type, id);
    return toAnswer(
      page,
      await this.prisma.pageSeo.findUnique({ where: { id: page } }),
    );
  }

  async save(
    type: string,
    pageId: string,
    { version, title, description }: PageSeoInput,
    actor: Actor,
  ) {
    const id = pageNamed(type, pageId);
    const saved = await this.prisma.$transaction(async (tx) => {
      const before = toAnswer(
        id,
        await tx.pageSeo.findUnique({ where: { id } }),
      );
      if (before.version !== version) throw versionConflict('page');
      const data = {
        title,
        description,
        version: version + 1,
        updatedAt: new Date(),
      };
      if (before.updatedAt === null) {
        await tx.pageSeo.create({ data: { id, ...data } }).catch((error) => {
          throw isUniqueViolation(error) ? versionConflict('page') : error;
        });
      } else {
        // Checked again as it is written: two saves at once, and only one wins.
        const { count } = await tx.pageSeo.updateMany({
          where: { id, version },
          data,
        });
        if (count === 0) throw versionConflict('page');
      }
      await this.audit.write(tx, actor, {
        action: 'updated',
        entity: { type: 'page-seo', id, label: id },
        changes: changedFields(
          ['title', 'description'],
          {
            title: before.title || null,
            description: before.description || null,
          },
          { title: title || null, description: description || null },
        ),
      });
      return tx.pageSeo.findUniqueOrThrow({ where: { id } });
    });
    await this.storefront.refresh([PAGE_SEO_TAG]);
    return toAnswer(id, saved);
  }
}

/** "home/home", "page/about"; any other pair doesn't exist. */
function pageNamed(type: string, id: string): SeoPage {
  const page = SEO_PAGES.find((name) => name === id);
  if (!page || typeOf(page) !== type)
    throw notFound('This page does not exist.');
  return page;
}
