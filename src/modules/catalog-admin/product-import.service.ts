import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { StoreError } from '../../core/store-api/store-error.js';
import { CatalogStore } from '../catalog/catalog.store.js';
import { readOptions, sizesOf } from '../catalog/shop-options.js';
import { AuditService, type Actor } from '../staff/audit.service.js';
import { checkChoices } from './product-choices.js';
import {
  asEntity,
  freeSlug,
  newProductId,
  syncSkus,
} from './product-editor.service.js';
import {
  importRowSchema,
  type ImportRow,
  type ProductImport,
} from './product.schemas.js';

/** "Linen shirt" → "linen-shirt"; a Bangla name leaves nothing to make an address of. */
const slugOf = (name: string) =>
  name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || `product-${randomBytes(4).toString('hex')}`;

export interface Refused {
  line: number;
  code: string;
  /** The first field that is wrong. */
  field: string | null;
}

/** Products from a file: drafts only, and no product that exists is ever changed. */
@Injectable()
export class ProductImportService {
  constructor(
    private readonly store: CatalogStore,
    private readonly audit: AuditService,
  ) {}

  /** Good lines are saved, the others come back with what is wrong. */
  import({ rows }: ProductImport, actor: Actor) {
    return this.store.write(async (tx) => {
      const categories = await tx.category.findMany();
      const options = await readOptions(tx);
      const created: { line: number; id: string; name: string }[] = [];
      const refused: Refused[] = [];
      for (const { line, ...fields } of rows) {
        const row = importRowSchema.safeParse(fields);
        if (!row.success) {
          const [field = null] = row.error.issues[0]?.path ?? [];
          refused.push({
            line,
            code: 'VALIDATION_FAILED',
            field: field === null ? null : String(field),
          });
          continue;
        }
        const { data } = row;
        // Checked before anything is written: a refused line leaves nothing behind.
        const sizeSet = tryChoices(() =>
          checkChoices(data, categories, options),
        );
        if (typeof sizeSet !== 'string') {
          refused.push({ line, ...sizeSet });
          continue;
        }
        const product = await tx.product.create({
          data: {
            ...columns(data),
            id: newProductId(),
            slug: await freeSlug(tx, slugOf(data.name)),
            sizeSet,
            sizes: sizesOf(options, sizeSet).filter((size) =>
              data.sizes.includes(size),
            ),
          },
        });
        await syncSkus(tx, product.id, actor.staff.name);
        await this.audit.write(tx, actor, {
          action: 'imported',
          entity: asEntity(product),
        });
        created.push({ line, id: product.id, name: product.name });
      }
      return { created, refused };
    });
  }
}

const columns = ({ categoryId, ageGroup, ...row }: ImportRow) => ({
  ...row,
  categoryPath: categoryId,
  ageGroupPath: ageGroup,
  status: 'draft' as const,
});

function tryChoices(check: () => string): string | Omit<Refused, 'line'> {
  try {
    return check();
  } catch (error) {
    if (!(error instanceof StoreError)) throw error;
    const { fieldErrors = {} } = error.getResponse() as {
      fieldErrors?: Record<string, string[]>;
    };
    return { code: error.code, field: Object.keys(fieldErrors)[0] ?? null };
  }
}
