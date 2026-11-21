import { Body, Controller, Get, Param, Patch, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { requireTranslationLocale } from './content-locale';
import { ContentTranslationsService } from './content-translations.service';
import { requireResource } from './translation-fields';

@ApiTags('content-translations')
@ApiBearerAuth()
@Controller('content-translations')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class ContentTranslationsController {
  constructor(private readonly translations: ContentTranslationsService) {}

  @Get(':resource/:id')
  list(@Param('resource') resource: string, @Param('id') id: string) {
    return this.translations.list(requireResource(resource), id);
  }

  @Patch(':resource/:id/:locale')
  save(
    @Param('resource') resource: string,
    @Param('id') id: string,
    @Param('locale') locale: string,
    @Body() payload: unknown,
  ) {
    return this.translations.save(requireResource(resource), id, requireTranslationLocale(locale), payload);
  }
}
