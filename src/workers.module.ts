import { Module } from '@nestjs/common';
import { MailWorkerModule } from './integrations/mail/mail-worker.module.js';
import { MediaWorkerModule } from './modules/media/media-worker.module.js';

/**
 * Every queue processor, so they can run apart from the HTTP API. AppModule loads this unless
 * APP_ROLE=api; `node dist/worker.js` runs it without HTTP. A new queue's processor goes in a
 * `<feature>-worker.module.ts` imported here, never in the module that adds the jobs.
 */
@Module({
  imports: [MailWorkerModule, MediaWorkerModule],
})
export class WorkersModule {}

/** Whether this process runs the queue workers (APP_ROLE `all` or `worker`). */
export const runsWorkers = (env: NodeJS.ProcessEnv): boolean =>
  env.APP_ROLE !== 'api';
