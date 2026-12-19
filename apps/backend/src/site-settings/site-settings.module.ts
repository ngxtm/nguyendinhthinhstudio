import { Module } from '@nestjs/common';
import { VideosController } from '../videos/videos.controller';
import { VideoAssetsController } from '../videos/video-assets.controller';
import { VideoAssetsService } from '../videos/video-assets.service';
import { TikTokPosterService } from '../videos/tiktok-poster.service';
import { SiteImagesController } from './site-images.controller';
import { HomeImagesController } from './home-images.controller';
import { SiteSettingsService } from './site-settings.service';
import { SiteSettingsController } from './site-settings.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { AuthModule } from '../auth/auth.module';
import { ImagesModule } from '../images/images.module';
import { HomepageCollectionController } from './homepage-collection.controller';
import { HomepageCollectionService } from './homepage-collection.service';

@Module({
  imports: [PrismaModule, AuthModule, ImagesModule],
  controllers: [
    VideosController,
    VideoAssetsController,
    SiteSettingsController,
    HomepageCollectionController,
    HomeImagesController,
    SiteImagesController,
  ],
  providers: [SiteSettingsService, HomepageCollectionService, VideoAssetsService, TikTokPosterService],
  exports: [SiteSettingsService],
})
export class SiteSettingsModule {}
