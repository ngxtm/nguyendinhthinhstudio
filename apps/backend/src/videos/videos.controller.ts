import { Body, ConflictException, Controller, Get, Header, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PublicLocale } from '@ndt/types';
import { Public } from '../auth/decorators/public.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { PublicLocalePipe } from '../content-translations/content-locale';
import { PrismaService } from '../prisma/prisma.service';
import { VideoAssetsService } from './video-assets.service';
import { TikTokPosterService } from './tiktok-poster.service';
import { type Catalog, initialCatalog, parseCatalog } from './video-catalog';

const key = 'video-catalog';
const conflict = () => new ConflictException('Danh sách đã thay đổi. Hãy tải lại trang trước khi lưu.');

@Controller('videos')
@UseGuards(JwtAuthGuard, RolesGuard)
export class VideosController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly assets: VideoAssetsService,
    private readonly posters: TikTokPosterService,
  ) {}

  private async read(): Promise<Catalog> {
    const row = await this.prisma.siteSettings.findUnique({ where: { key } });
    return row ? parseCatalog(JSON.parse(row.value)) : initialCatalog;
  }

  private async present(catalog: Catalog, locale?: PublicLocale) {
    const videos = await Promise.all(catalog.videos
      .filter(item => !locale || item.published)
      .map(async item => {
        const { videoKey, posterKey, translations, ...fields } = item;
        const translated = locale && translations?.[locale];
        const videoUrl = videoKey ? await this.assets.url(videoKey) : undefined;
        let autoPosterUrl: string | undefined;
        if (!posterKey || !locale) {
          if (videoKey) {
            autoPosterUrl = await this.assets.url(videoKey.replace(/\.mp4$/, '.webp'));
          } else if (item.tiktokUrl) {
            // A cache miss keeps warming R2 in the background even on slow upstreams.
            let timer: NodeJS.Timeout;
            autoPosterUrl = await Promise.race([
              this.posters.resolve(item.tiktokUrl),
              new Promise<undefined>(resolve => {
                timer = setTimeout(() => resolve(undefined), 1800);
              }),
            ]).finally(() => clearTimeout(timer));
          }
        }
        return {
          ...(locale ? fields : { ...item, autoPosterUrl }),
          title: translated?.title || item.title,
          description: translated?.description || item.description,
          videoUrl,
          posterUrl: posterKey ? await this.assets.url(posterKey) : autoPosterUrl,
        };
      }));
    if (!locale) return { ...catalog, videos };
    videos.sort((a, b) => Number(b.featured) - Number(a.featured));
    return { videos, categories: catalog.categories.filter(c => videos.some(v => v.category === c)) };
  }

  @Get()
  @Public()
  @Header('Cache-Control', 'no-store')
  async list(@Query('locale', PublicLocalePipe) locale: PublicLocale = 'vi') {
    return this.present(await this.read(), locale);
  }

  @Get('admin')
  @Roles('admin')
  @Header('Cache-Control', 'private, no-store')
  async admin() {
    return this.present(await this.read());
  }

  @Post('admin/tiktok-poster')
  @Roles('admin')
  @Header('Cache-Control', 'private, no-store')
  async preview(@Body('tiktokUrl') link: unknown) {
    return { posterUrl: await this.posters.resolve(link) };
  }

  @Patch('admin')
  @Roles('admin')
  async save(@Body() input: unknown) {
    const catalog = parseCatalog(input);
    const store = this.prisma.siteSettings;
    const row = await store.findUnique({ where: { key } });
    if (catalog.version !== (row ? JSON.parse(row.value).version : initialCatalog.version)) throw conflict();
    catalog.version = randomUUID();
    // Validate and sign asset keys before saving. URLs expire and are never persisted.
    const result = await this.present(catalog);
    const value = JSON.stringify(catalog);
    if (row) {
      const updated = await store.updateMany({ where: { key, value: row.value }, data: { value } });
      if (!updated.count) throw conflict();
    } else {
      const created = await store.createMany({ data: [{ key, value }], skipDuplicates: true });
      if (!created.count) throw conflict();
    }
    return result;
  }
}
