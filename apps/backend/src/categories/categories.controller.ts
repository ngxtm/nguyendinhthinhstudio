import {
  Controller,
  Get,
  Header,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  Query,
  Req,
} from '@nestjs/common';
import { CategoriesService } from './categories.service';
import { ConfirmLabelUsageDto } from '../albums/dto/confirm-label-usage.dto';
import type { AuditedRequest } from '../audit/audit.interceptor';
import { auditLabelCreation } from '../audit/label-creation';
import { CreateCategoryDto } from './dto/create-category.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';
import { ApiCreatedResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { PublicLocalePipe } from '../content-translations/content-locale';
import type { PublicLocale } from '@ndt/types';

@ApiTags('categories')
@Controller('categories')
@UseGuards(JwtAuthGuard, RolesGuard)
export class CategoriesController {
  constructor(private readonly categoriesService: CategoriesService) {}

  @Post()
  @Roles('admin')
  @ApiOperation({ summary: 'Tạo category mới' })
  @ApiCreatedResponse({ description: 'Category đã được tạo thành công' })
  create(@Body() dto: CreateCategoryDto, @Req() request: AuditedRequest) {
    return auditLabelCreation(request, 'category', () =>
      this.categoriesService.create(dto),
    );
  }

  @Get()
  @Public()
  @ApiOperation({ summary: 'Lấy danh sách tất cả categories' })
  @ApiCreatedResponse({ description: 'Lấy danh sách categories thành công' })
  findAll(@Query('locale', PublicLocalePipe) locale: PublicLocale) {
    return this.categoriesService.findAll(locale);
  }

  @Get('admin')
  @Roles('admin')
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({
    summary: 'Danh mục và số bộ ảnh đang liên kết, kể cả bản nháp',
  })
  findAdminAll() {
    return this.categoriesService.findAdminAll();
  }

  @Get('navigation')
  @Public()
  @ApiOperation({ summary: 'Lấy cây category công khai cho menu thư viện' })
  findPublicNavigation(
    @Query('locale', PublicLocalePipe) locale: PublicLocale,
  ) {
    return this.categoriesService.findPublicNavigation(locale);
  }

  @Get('indexable')
  @Public()
  @ApiOperation({ summary: 'Lấy các category đủ điều kiện lập chỉ mục' })
  findIndexable() {
    return this.categoriesService.findIndexable();
  }

  @Get('slug/:slug')
  @Public()
  @ApiOperation({ summary: 'Lấy category công khai theo slug' })
  findPublicBySlug(
    @Param('slug') slug: string,
    @Query('locale', PublicLocalePipe) locale: PublicLocale,
  ) {
    return this.categoriesService.findPublicBySlug(slug, locale);
  }

  @Get(':id')
  @Public()
  @ApiOperation({ summary: 'Lấy category theo ID' })
  @ApiCreatedResponse({ description: 'Lấy category thành công' })
  findOne(
    @Param('id') id: string,
    @Query('locale', PublicLocalePipe) locale: PublicLocale,
  ) {
    return this.categoriesService.findOne(id, locale);
  }

  @Patch(':id')
  @Roles('admin')
  @ApiOperation({ summary: 'Cập nhật category' })
  @ApiCreatedResponse({ description: 'Cập nhật category thành công' })
  update(
    @Param('id') id: string,
    @Body() updateCategoryDto: UpdateCategoryDto,
  ) {
    return this.categoriesService.update(id, updateCategoryDto);
  }

  @Delete(':id')
  @Roles('admin')
  @ApiOperation({ summary: 'Xóa category' })
  @ApiCreatedResponse({ description: 'Category đã được xóa thành công' })
  remove(@Param('id') id: string, @Query() preview: ConfirmLabelUsageDto) {
    return this.categoriesService.remove(id, preview.usageVersion);
  }

  @Get(':id/usage')
  @Roles('admin')
  @ApiOperation({ summary: 'Kiểm tra category đang được sử dụng ở đâu' })
  @ApiCreatedResponse({ description: 'Lấy thông tin usage thành công' })
  checkUsage(@Param('id') id: string) {
    return this.categoriesService.checkUsage(id);
  }

  @Get(':id/ai-guidance')
  @Roles('admin')
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: 'Giải thích cho AI' })
  aiGuidance(@Param('id') id: string) {
    return this.categoriesService.aiGuidance(id);
  }

  @Post(':id/bulk-remove')
  @Roles('admin')
  @ApiOperation({ summary: 'Gỡ danh mục khỏi các bộ ảnh đã xác nhận' })
  @ApiCreatedResponse({ description: 'Gỡ liên kết trực tiếp thành công' })
  bulkRemoveFromAlbums(
    @Param('id') id: string,
    @Body() dto: ConfirmLabelUsageDto,
  ) {
    return this.categoriesService.bulkRemoveFromAlbums(id, dto.usageVersion);
  }
}
