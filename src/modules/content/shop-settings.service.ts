import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service.js';
import { unavailable } from '../../core/store-api/store-error.js';
import {
  settingSchemas,
  type SettingKey,
  type Settings,
} from './content.schemas.js';

/** The shop's content and rules that are kept in SiteSetting. */
@Injectable()
export class ShopSettingsService {
  private readonly logger = new Logger(ShopSettingsService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Null when it isn't there or can't be used: for parts the shop can leave out. */
  async find<K extends SettingKey>(key: K): Promise<Settings[K] | null> {
    const row = await this.prisma.siteSetting.findUnique({ where: { key } });
    const parsed = settingSchemas[key].safeParse(row?.value);
    if (parsed.success) return parsed.data as Settings[K];
    this.logger.error(
      row
        ? `The stored "${key}" setting is not valid`
        : `The "${key}" setting is missing: run \`npm run db:seed\``,
    );
    return null;
  }

  /** For what must never be guessed, such as a fee or a limit. */
  async get<K extends SettingKey>(key: K): Promise<Settings[K]> {
    const setting = await this.find(key);
    if (!setting) throw unavailable(`The "${key}" setting is not usable.`);
    return setting;
  }
}
