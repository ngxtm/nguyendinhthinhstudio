import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { SlugRedirectsController } from './slug-redirects.controller';

@Module({
  imports: [PrismaModule],
  controllers: [SlugRedirectsController],
})
export class SlugRedirectsModule {}
