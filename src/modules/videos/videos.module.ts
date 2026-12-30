import { Module } from '@nestjs/common';
import { MediaModule } from '../media/media.module.js';
import { StaffModule } from '../staff/staff.module.js';
import { VideoConverter } from './video-converter.service.js';
import { VideosController } from './videos.controller.js';
import { VideosService } from './videos.service.js';

/**
 * Videos in the banners of the home page: staff upload one file in pieces (/api/admin/videos), the
 * worker makes a wide and an upright version of it, and /api/media/video serves them. The home page
 * itself is in the content module.
 */
@Module({
  imports: [MediaModule, StaffModule],
  controllers: [VideosController],
  providers: [VideosService, VideoConverter],
  // VideoConverter is for MediaWorkerModule.
  exports: [VideosService, VideoConverter],
})
export class VideosModule {}
