import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../auth/decorators/public.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { ContactClickDto } from './dto/contact-click.dto';
import { ContactReportQueryDto } from './dto/contact-report-query.dto';
import { StatsService } from './stats.service';

@ApiTags('stats')
@Controller('stats')
@UseGuards(JwtAuthGuard, RolesGuard)
export class StatsController {
  constructor(private readonly stats: StatsService) {}

  @Post('contact-clicks')
  @Public()
  @HttpCode(204)
  @Throttle({ default: { limit: 30, ttl: 60000 } }) // same as the view counter
  recordClick(@Body() dto: ContactClickDto) {
    return this.stats.recordClick(dto.channel, dto.albumSlug);
  }

  @Get('contact')
  @Roles('admin')
  @Header('Cache-Control', 'no-store')
  getContactReport(@Query() query: ContactReportQueryDto) {
    return this.stats.getContactReport(query.days);
  }
}
