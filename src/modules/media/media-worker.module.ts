import { Module } from '@nestjs/common';
import { VideosModule } from '../videos/videos.module.js';
import { MediaModule } from './media.module.js';
import { MediaVideoWorker } from './media-video.worker.js';

/** Processes uploaded videos and audio, those for the home page too. Loaded only where workers run (WorkersModule). */
@Module({
  imports: [MediaModule, VideosModule],
  providers: [MediaVideoWorker],
})
export class MediaWorkerModule {}
