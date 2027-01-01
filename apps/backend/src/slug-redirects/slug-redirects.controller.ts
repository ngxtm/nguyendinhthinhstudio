import { Controller, Get, NotFoundException, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { publicAlbum } from '../albums/public-album';
import { Public } from '../auth/decorators/public.decorator';
import { PrismaService } from '../prisma/prisma.service';

const types = ['album', 'tag', 'category'] as const;

export class FindSlugRedirectDto {
  @IsIn(types)
  type!: (typeof types)[number];

  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  slug!: string;
}

@ApiTags('slug-redirects')
@Controller('slug-redirects')
export class SlugRedirectsController {
  constructor(private readonly prisma: PrismaService) {}

  /** The current address of whatever used to be at this one. */
  @Get()
  // Also keeps the rate limiter off: the web server asks for every visitor.
  @Public()
  async find(@Query() { type, slug }: FindSlugRedirectDto) {
    const moved = await this.prisma.slugRedirect.findUnique({
      where: { type_oldSlug: { type, oldSlug: slug } },
    });
    const current = moved && (await this.currentSlug(type, moved.targetId));
    if (!current) throw new NotFoundException();
    return { slug: current.slug };
  }

  private currentSlug(type: FindSlugRedirectDto['type'], id: string) {
    const select = { slug: true } as const;
    // A draft or removed album must not give its new address away.
    if (type === 'album')
      return this.prisma.album.findFirst({
        where: { id, ...publicAlbum },
        select,
      });
    if (type === 'tag')
      return this.prisma.tag.findUnique({ where: { id }, select });
    return this.prisma.category.findUnique({ where: { id }, select });
  }
}
