import { Global, Module } from '@nestjs/common';
import { AdminPolicy } from './admin.policy.js';

/** Role policies that any feature module can use with @Can(). */
@Global()
@Module({
  providers: [AdminPolicy],
  exports: [AdminPolicy],
})
export class PoliciesModule {}
