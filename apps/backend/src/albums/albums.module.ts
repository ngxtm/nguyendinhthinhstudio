import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AlbumsService } from './albums.service';
import { AlbumsController } from './albums.controller';
import { AlbumSuggestionsController } from './ai-suggestions/album-suggestions.controller';
import { AlbumSuggestionsService } from './ai-suggestions/album-suggestions.service';
import { AlbumScansController } from './ai-suggestions/album-scans.controller';
import { AlbumScansService } from './ai-suggestions/album-scans.service';
import { AlbumScanWorker } from './ai-suggestions/album-scan.worker';
import { AlbumReviewsService } from './ai-suggestions/album-reviews.service';
import { RecommendationService } from './recommendation.service';
import { PrismaModule } from '../prisma/prisma.module';
import { AuthModule } from '../auth/auth.module';
import { ImagesModule } from '../images/images.module';

@Module({
  imports: [PrismaModule, AuthModule, ConfigModule, ImagesModule],
  controllers: [
    AlbumsController,
    AlbumSuggestionsController,
    AlbumScansController,
  ],
  providers: [
    AlbumsService,
    RecommendationService,
    AlbumSuggestionsService,
    AlbumScansService,
    AlbumScanWorker,
    AlbumReviewsService,
  ],
  exports: [AlbumsService, RecommendationService],
})
export class AlbumsModule {}
