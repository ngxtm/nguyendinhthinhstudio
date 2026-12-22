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
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  AUDIT_DETAILS,
  type AuditedRequest,
} from '../../audit/audit.interceptor';
import { Roles } from '../../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { AlbumScansService } from './album-scans.service';
import { AlbumReviewsService } from './album-reviews.service';
import {
  ReviewDecision,
  ReviewPage,
  ScanPage,
  SuggestionTarget,
} from './suggestions.dto';

@ApiTags('albums')
@ApiBearerAuth('bearer')
@Controller('albums/admin/ai-suggestions')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class AlbumScansController {
  constructor(
    private readonly scans: AlbumScansService,
    private readonly reviews: AlbumReviewsService,
  ) {}

  @Get('reviews')
  @Header('Cache-Control', 'no-store')
  pending(@Query() query: ReviewPage) {
    return this.reviews.list(query);
  }

  @Post('reviews')
  @HttpCode(200)
  async decide(
    @Body() decision: ReviewDecision,
    @Req() request: AuditedRequest,
  ) {
    const { action, ids } = decision;
    request[AUDIT_DETAILS] = {
      action: 'album_suggestion.' + action,
      resourceType: 'album_suggestion',
      resourceId: ids.length === 1 ? ids[0] : undefined,
      metadata: { requestedIds: ids },
    };
    const { counts, targets } = await this.reviews.decide(decision);
    request[AUDIT_DETAILS].metadata = { requestedIds: ids, ...counts, targets };
    return counts;
  }

  @Get('scans')
  @Header('Cache-Control', 'no-store')
  list(@Query() query: ScanPage) {
    return this.scans.list(query.page);
  }

  @Post('scans')
  async start(
    @Body() target: SuggestionTarget,
    @Req() request: AuditedRequest,
  ) {
    request[AUDIT_DETAILS] = {
      action: 'album_scan.start',
      resourceType: 'album_scan',
      metadata: { tagId: target.tagId, categoryId: target.categoryId },
    };
    const scan = await this.scans.start(target);
    request[AUDIT_DETAILS].resourceId = scan.id;
    return scan;
  }

  @Post('scans/:id/pause')
  @HttpCode(200)
  pause(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() request: AuditedRequest,
  ) {
    request[AUDIT_DETAILS] = {
      action: 'album_scan.pause',
      resourceType: 'album_scan',
      resourceId: id,
    };
    return this.scans.control(id, 'pause');
  }

  @Post('scans/:id/resume')
  @HttpCode(200)
  resume(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() request: AuditedRequest,
  ) {
    request[AUDIT_DETAILS] = {
      action: 'album_scan.resume',
      resourceType: 'album_scan',
      resourceId: id,
    };
    return this.scans.control(id, 'resume');
  }
}
