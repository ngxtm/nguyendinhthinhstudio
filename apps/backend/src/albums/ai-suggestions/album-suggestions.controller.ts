import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { AlbumSuggestionsService } from './album-suggestions.service';
import {
  DraftMeaning,
  ListSuggestionCandidates,
  PreviewSuggestions,
} from './suggestions.dto';

@ApiTags('albums')
@ApiBearerAuth('bearer')
@Controller('albums/admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class AlbumSuggestionsController {
  constructor(private readonly suggestions: AlbumSuggestionsService) {}

  @Get('ai-suggestions/candidates')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary:
      'List published albums missing a specific tag or category without running AI',
  })
  candidates(@Query() query: ListSuggestionCandidates) {
    return this.suggestions.candidates(query);
  }

  @Post('ai-suggestions/meaning')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Draft what a label means for the AI, without saving it',
  })
  draftMeaning(@Body() label: DraftMeaning) {
    return this.suggestions.draftMeaning(label);
  }

  @Post(':id/ai-suggestions')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Preview missing album tags and categories without saving',
  })
  preview(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() target: PreviewSuggestions,
  ) {
    return this.suggestions.preview(id, target);
  }
}
