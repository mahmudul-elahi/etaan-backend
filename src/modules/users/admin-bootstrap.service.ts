import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { parseIdentifier } from '../../core/identifier/identifier.js';
import type { Env } from '../../core/config/env.validation.js';
import { UsersService } from './users.service.js';

/** Promotes the accounts listed in ADMIN_IDENTIFIERS to admin. Admins can't be created through the API. */
@Injectable()
export class AdminBootstrapService implements OnApplicationBootstrap {
  private readonly logger = new Logger(AdminBootstrapService.name);

  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly users: UsersService,
  ) {}

  async onApplicationBootstrap() {
    const raw = this.config.get('ADMIN_IDENTIFIERS', { infer: true });
    for (const entry of raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)) {
      const identifier = parseIdentifier(entry);
      if (!identifier) {
        this.logger.warn(`Skipping invalid ADMIN_IDENTIFIERS entry "${entry}"`);
        continue;
      }
      await this.users.ensureAdmin(identifier);
    }
  }
}
