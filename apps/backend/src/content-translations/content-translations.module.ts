import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PrismaModule } from '../prisma/prisma.module';
import { ContentTranslationsController } from './content-translations.controller';
import { ContentTranslationsService } from './content-translations.service';

@Module({
  imports: [AuthModule, PrismaModule],
  controllers: [ContentTranslationsController],
  providers: [ContentTranslationsService],
})
export class ContentTranslationsModule {}
