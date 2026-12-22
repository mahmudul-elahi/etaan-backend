import { Global, Module } from '@nestjs/common';
import { BrowserLimits } from './browser-limits.js';

/** What the storefront API's guards need. Global, as those guards run in every feature's module. */
@Global()
@Module({ providers: [BrowserLimits], exports: [BrowserLimits] })
export class StoreApiModule {}
