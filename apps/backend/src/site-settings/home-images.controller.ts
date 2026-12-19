import { Controller, Get, Header } from '@nestjs/common';
import { Public } from '../auth/decorators/public.decorator';
import { ImageUrlService } from '../images/image-url.service';

// Only sign the fixed public Home assets. Never take an object key from a request.
const assets = [
  { key: 'home/collection/collection-01.webp', width: 1707, height: 2560 },
  { key: 'home/collection/collection-02.webp', width: 1707, height: 2560 },
  { key: 'home/collection/collection-03.webp', width: 1707, height: 2560 },
  { key: 'home/collection/collection-04.webp', width: 1707, height: 2560 },
  { key: 'home/collection/collection-05.webp', width: 1708, height: 2560 },
  { key: 'home/collection/collection-06.webp', width: 1707, height: 2560 },
  { key: 'home/hero/hero-01.webp', width: 2560, height: 1440 },
  { key: 'home/hero/hero-02.webp', width: 2560, height: 1707 },
  { key: 'home/hero/hero-03.webp', width: 2560, height: 1440 },
  { key: 'home/hero/hero-04.webp', width: 2560, height: 1440 },
];

@Controller('home-images')
export class HomeImagesController {
  constructor(private readonly urls: ImageUrlService) {}

  @Public()
  @Get()
  @Header('Cache-Control', 'public, max-age=60, s-maxage=3600')
  list() {
    return Object.fromEntries(
      assets.map(({ key, width, height }) => [
        key.split('/').pop(),
        { width, height, ...this.urls.getVariantUrls(key) },
      ]),
    );
  }
}
