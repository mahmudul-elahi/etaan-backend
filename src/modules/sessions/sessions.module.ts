import { Module } from '@nestjs/common';
import { SessionsService } from './sessions.service.js';

/** Token sign-ins of the storefront's customers and staff. */
@Module({ providers: [SessionsService], exports: [SessionsService] })
export class SessionsModule {}
