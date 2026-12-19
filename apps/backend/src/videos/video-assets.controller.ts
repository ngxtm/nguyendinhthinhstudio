import {
  Controller,
  Header,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { tmpdir } from 'node:os';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { MAX_VIDEO_BYTES, VideoAssetsService } from './video-assets.service';

@Controller('videos/admin/assets')
@UseGuards(JwtAuthGuard, RolesGuard)
export class VideoAssetsController {
  constructor(private readonly assets: VideoAssetsService) {}

  @Post()
  @Roles('admin')
  @Header('Cache-Control', 'private, no-store')
  @UseInterceptors(
    FileInterceptor('file', {
      dest: tmpdir(),
      limits: { fileSize: MAX_VIDEO_BYTES, files: 1, fields: 0 },
    }),
  )
  upload(@UploadedFile() file?: Express.Multer.File) {
    return this.assets.upload(file);
  }
}
