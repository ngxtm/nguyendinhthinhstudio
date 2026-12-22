import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TagsService } from './tags.service';
import { TagsController } from './tags.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { AlbumsModule } from '../albums/albums.module';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [PrismaModule, ConfigModule, AuthModule, AlbumsModule],
  controllers: [TagsController],
  providers: [TagsService],
})
export class TagsModule {}
