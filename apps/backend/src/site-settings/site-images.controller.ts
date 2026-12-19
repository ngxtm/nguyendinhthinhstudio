import {
  Controller,
  Get,
  Header,
  NotFoundException,
  Param,
} from '@nestjs/common';
import { Public } from '../auth/decorators/public.decorator';
import { ImageUrlService } from '../images/image-url.service';

// Only sign known public objects, never a path supplied by the caller.
const assets = [
  { key: 'pricing/ca-nhan.webp', width: 1700, height: 2560 },
  { key: 'pricing/couple.webp', width: 1708, height: 2560 },
  { key: 'pricing/gia-dinh.webp', width: 1707, height: 2560 },
  { key: 'pricing/wedding.webp', width: 1707, height: 2560 },
  { key: 'services/cd.webp', width: 735, height: 1103 },
  { key: 'services/dv-2.webp', width: 1830, height: 2560 },
  { key: 'services/dv.webp', width: 2050, height: 2560 },
  { key: 'services/ip-1.webp', width: 736, height: 552 },
  { key: 'services/ip-2.webp', width: 736, height: 491 },
  { key: 'services/ip-3.webp', width: 2560, height: 1707 },
  { key: 'services/makeup-1.webp', width: 735, height: 919 },
  { key: 'services/makeup-2.webp', width: 736, height: 1308 },
  { key: 'services/svp.webp', width: 640, height: 640 },
  { key: 'about/gioi-thieu-1.webp', width: 1536, height: 1024 },
  { key: 'about/gioi-thieu-2.webp', width: 1536, height: 1024 },
  { key: 'process/p1.webp', width: 1441, height: 2560 },
  { key: 'process/p2.webp', width: 2188, height: 2560 },
  { key: 'process/p3.webp', width: 1921, height: 2560 },
  { key: 'process/qt-1.webp', width: 550, height: 807 },
  { key: 'process/qt-10.webp', width: 576, height: 1024 },
  { key: 'process/qt-11.webp', width: 736, height: 1105 },
  { key: 'process/qt-2.1.webp', width: 474, height: 711 },
  { key: 'process/qt-2.2.webp', width: 736, height: 1308 },
  { key: 'process/qt-3.webp', width: 736, height: 1104 },
  { key: 'process/qt-4.webp', width: 736, height: 981 },
  { key: 'process/qt-5.webp', width: 736, height: 1308 },
  { key: 'process/qt-6.1.webp', width: 736, height: 1307 },
  { key: 'process/qt-6.2.webp', width: 736, height: 1310 },
  { key: 'process/qt-7.webp', width: 736, height: 920 },
  { key: 'process/qt-8.webp', width: 736, height: 1145 },
  { key: 'process/qt-9.webp', width: 736, height: 1105 },
  { key: 'contact/seemore1.webp', width: 736, height: 981 },
  { key: 'contact/seemore2.webp', width: 736, height: 981 },
  { key: 'contact/seemore3.webp', width: 736, height: 920 },
];

@Controller('site-images')
export class SiteImagesController {
  constructor(private readonly urls: ImageUrlService) {}

  @Public()
  @Get(':section')
  @Header('Cache-Control', 'public, max-age=60, s-maxage=3600')
  list(@Param('section') section: string) {
    const selected = assets.filter(({ key }) => {
      if (
        section === 'services' &&
        (key.startsWith('contact/') || key === 'about/gioi-thieu-1.webp')
      )
        return true;
      return key.split('/')[0] === section;
    });
    if (!selected.length) throw new NotFoundException();

    return Object.fromEntries(
      selected.map(({ key, width, height }) => [
        key,
        { width, height, ...this.urls.getVariantUrls(key) },
      ]),
    );
  }
}
