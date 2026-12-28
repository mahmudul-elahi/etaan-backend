import { Injectable } from '@nestjs/common';
import { oneAtATime } from '../../core/database/one-at-a-time.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import {
  badChoice,
  unavailable,
  versionConflict,
} from '../../core/store-api/store-error.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PHOTO_TYPES } from '../catalog/product-facts.js';
import { recordMediaUse } from '../media/media-use.js';
import {
  AuditService,
  changedFields,
  type Actor,
} from '../staff/audit.service.js';
import {
  settingSchemas,
  type SettingKey,
  type Settings,
} from './content.schemas.js';
import { mediaIdsOf, uploadsBehind, type Picture } from './pictures.js';
import type {
  DeliverySettings,
  InvoiceSettings,
  StoreSettings,
} from './settings.schemas.js';

type Tx = Prisma.TransactionClient;

/** Until staff save theirs. A fee or a limit has no such value: it must be there. */
const EMPTY = {
  store: {
    name: '',
    phone: '',
    email: '',
    address: '',
    openingHours: '',
    social: { facebook: '', instagram: '', youtube: '', tiktok: '' },
    logo: null,
    icon: null,
  },
  invoice: { bin: '', vatPercent: null },
  home: [],
  announcement: { messages: [] },
} satisfies Partial<Settings>;

type Texts = Record<string, string | number | null>;

/** Settings as the staff console shows and saves them. */
@Injectable()
export class AdminSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async all() {
    const [store, delivery, checkout, invoice] = await Promise.all([
      readSetting(this.prisma, 'store'),
      readSetting(this.prisma, 'delivery'),
      readSetting(this.prisma, 'checkout'),
      readSetting(this.prisma, 'invoice'),
    ]);
    return {
      store: { ...store.value, version: store.version },
      delivery: {
        ...delivery.value,
        codMaxAmount: checkout.value.codMaxAmount,
        version: delivery.version,
      },
      invoice: { ...invoice.value, version: invoice.version },
    };
  }

  /** The shop's name, contact and links, for everyone. */
  async publicStore() {
    return (await readSetting(this.prisma, 'store')).value;
  }

  async saveStore(
    { version, logo, icon, ...store }: StoreSettings,
    actor: Actor,
  ) {
    await this.save(
      'store',
      version,
      async (tx, before) => {
        const after = {
          ...store,
          logo: logo === undefined ? before.logo : await logoOf(tx, logo),
          icon: icon === undefined ? before.icon : await iconOf(tx, icon),
        };
        await recordMediaUse(
          tx,
          { entityType: 'content', entityId: 'store', field: 'brand' },
          mediaIdsOf([after.logo, after.icon].filter((each) => each !== null)),
        );
        return after;
      },
      actor,
      ({ social, logo: shownLogo, icon: shownIcon, ...rest }) => ({
        ...rest,
        ...social,
        logo: shownLogo?.src ?? null,
        icon: shownIcon?.src ?? null,
      }),
    );
    return this.all();
  }

  /** The limit for cash on delivery is kept with the other rules of the checkout. */
  async saveDelivery(
    { version, codMaxAmount, ...delivery }: DeliverySettings,
    actor: Actor,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await oneAtATime(tx, 'settings');
      const before = await readSetting(tx, 'delivery');
      if (before.version !== version) throw versionConflict('setting');
      const checkout = (await readSetting(tx, 'checkout')).value;
      await writeSetting(tx, 'delivery', delivery, version);
      await tx.siteSetting.update({
        where: { key: 'checkout' },
        data: { value: { ...checkout, codMaxAmount } },
      });
      const shown = (value: Settings['delivery'], limit: number): Texts => ({
        ...Object.fromEntries(
          value.zones.flatMap(({ id, name, fee, etaDays }) => [
            [`${id} name`, name],
            [`${id} fee`, fee],
            [`${id} days`, `${etaDays.min}–${etaDays.max}`],
          ]),
        ),
        freeShippingThreshold: value.freeShippingThreshold,
        codMaxAmount: limit,
      });
      await this.log(
        tx,
        actor,
        'delivery',
        shown(before.value, checkout.codMaxAmount),
        shown(delivery, codMaxAmount),
      );
    });
    return this.all();
  }

  /** Invoices that exist keep the number and the rate they were made with. */
  async saveInvoice({ version, ...invoice }: InvoiceSettings, actor: Actor) {
    await this.save(
      'invoice',
      version,
      () => Promise.resolve(invoice),
      actor,
      (value) => value,
    );
    return this.all();
  }

  private async save<K extends 'store' | 'invoice'>(
    key: K,
    version: number,
    change: (tx: Tx, before: Settings[K]) => Promise<Settings[K]>,
    actor: Actor,
    shown: (value: Settings[K]) => Texts,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await oneAtATime(tx, 'settings');
      const before = await readSetting(tx, key);
      if (before.version !== version) throw versionConflict('setting');
      const value = await change(tx, before.value);
      await writeSetting(tx, key, value, version);
      await this.log(tx, actor, key, shown(before.value), shown(value));
    });
  }

  private log(tx: Tx, actor: Actor, id: string, before: Texts, after: Texts) {
    return this.audit.write(tx, actor, {
      action: 'updated',
      entity: { type: 'setting', id, label: id },
      changes: changedFields(
        Object.keys(after),
        {
          ...Object.fromEntries(Object.keys(after).map((k) => [k, null])),
          ...before,
        },
        after,
      ),
    });
  }
}

/** The sides of the tab icon: browsers and phones make their sizes from it. */
const ICON_SIDE = 512;

/** Uploads of ours only: this one is on every page, and an icon has to be what it says. */
async function logoOf(tx: Tx, logo: Picture | null): Promise<Picture | null> {
  if (!logo) return null;
  const [file] = await uploadsBehind(tx, [logo], PHOTO_TYPES);
  if (!file) throw badChoice('logo');
  return { ...logo, ...file };
}

async function iconOf(tx: Tx, icon: Picture | null): Promise<Picture | null> {
  if (!icon) return null;
  const [file] = await uploadsBehind(tx, [icon], ['image/png']);
  if (file?.width !== ICON_SIDE || file.height !== ICON_SIDE)
    throw badChoice('icon');
  return { ...icon, ...file };
}

/** A setting with its version, as staff see it. */
export async function readSetting<K extends SettingKey>(
  db: Tx,
  key: K,
): Promise<{ value: Settings[K]; version: number }> {
  const row = await db.siteSetting.findUnique({ where: { key } });
  const parsed = settingSchemas[key].safeParse(row?.value);
  const value = parsed.success
    ? parsed.data
    : (EMPTY as Partial<Settings>)[key];
  if (!value) throw unavailable(`The "${key}" setting is not usable.`);
  return { value: value as Settings[K], version: row?.version ?? 1 };
}

export async function writeSetting(
  tx: Tx,
  key: string,
  value: object,
  version: number,
) {
  const data = {
    value: value as Prisma.InputJsonObject,
    version: version + 1,
  };
  await tx.siteSetting.upsert({
    where: { key },
    create: { key, ...data },
    update: data,
  });
}
