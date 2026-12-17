import { Module } from '@nestjs/common';
import { MediaModule } from './media.module.js';
import { MediaVideoWorker } from './media-video.worker.js';

/** Processes uploaded videos and audio. Loaded only where workers run (WorkersModule). */
@Module({
  imports: [MediaModule],
  providers: [MediaVideoWorker],
})
export class MediaWorkerModule {}
