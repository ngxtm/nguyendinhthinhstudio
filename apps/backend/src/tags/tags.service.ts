import {
  Injectable,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
import { CreateTagDto } from './dto/create-tag.dto';
import { UpdateTagDto } from './dto/update-tag.dto';
import { PrismaService } from '../prisma/prisma.service';
import {
  previewLabelUsage,
  removeDirectAssignments,
} from '../albums/album-label-usage';
import { RecommendationService } from '../albums/recommendation.service';
import { ConfigService } from '@nestjs/config';
import { automaticScan } from '../albums/ai-suggestions/album-scan.config';
import {
  readExclusions,
  readMeaning,
  saveExclusions,
  saveMeaning,
} from '../albums/ai-suggestions/label-guidance';
import { AlbumsService } from '../albums/albums.service';
import {
  deleteUnusedLabel,
  writeClassification,
} from '../albums/album-label-locks';
import { publicAlbum, publicAlbumListInclude } from '../albums/public-album';
import { QueryTagAlbumsDto } from './dto/query-tag-albums.dto';
import {
  localizePublicAlbums,
  localizePublicTags,
} from '../content-translations/public-content';
import type { PublicLocale } from '@ndt/types';

@Injectable()
export class TagsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly albumsService: AlbumsService,
    private readonly recommendations: RecommendationService,
    private readonly config: ConfigService,
  ) {}

  async create(createTagDto: CreateTagDto) {
    // Check if name or slug already exists
    const existing = await this.prisma.tag.findFirst({
      where: {
        OR: [{ name: createTagDto.name }, { slug: createTagDto.slug }],
      },
    });

    if (existing) {
      if (existing.name === createTagDto.name) {
        throw new ConflictException(
          `Tag với tên "${createTagDto.name}" đã tồn tại`,
        );
      }
      if (existing.slug === createTagDto.slug) {
        throw new ConflictException(
          `Tag với slug "${createTagDto.slug}" đã tồn tại`,
        );
      }
    }

    const { aiMeaning, excludedTagIds, ...data } = createTagDto;
    const aiScan = automaticScan(this.config, data.name, aiMeaning);
    // The scan must not start before its guidance is saved.
    return writeClassification(this.prisma, async (tx) => {
      const tag = await tx.tag.create({
        data: { ...data, aiScan },
        include: { aiScan: !!aiScan && { select: { id: true } } },
      });
      if (aiMeaning) await saveMeaning(tx, { tagId: tag.id }, aiMeaning);
      if (excludedTagIds?.length)
        await saveExclusions(tx, tag.id, excludedTagIds);
      return tag;
    });
  }

  async findAll(locale: PublicLocale = 'vi') {
    const tags = await this.prisma.tag.findMany({
      orderBy: {
        name: 'asc',
      },
    });
    return localizePublicTags(this.prisma, locale, tags);
  }

  async findOne(id: string, locale: PublicLocale = 'vi') {
    const tag = await this.prisma.tag.findUnique({
      where: { id },
    });

    if (!tag) {
      throw new NotFoundException(`Tag với ID "${id}" không tồn tại`);
    }

    const [localized] = await localizePublicTags(this.prisma, locale, [tag]);
    return localized;
  }

  async update(id: string, updateTagDto: UpdateTagDto) {
    // Check if tag exists
    const existing = await this.prisma.tag.findUnique({
      where: { id },
    });

    if (!existing) {
      throw new NotFoundException(`Tag với ID "${id}" không tồn tại`);
    }

    // Check if name or slug conflicts with other tags
    if (updateTagDto.name || updateTagDto.slug) {
      const conflict = await this.prisma.tag.findFirst({
        where: {
          AND: [
            { id: { not: id } },
            {
              OR: [
                updateTagDto.name ? { name: updateTagDto.name } : {},
                updateTagDto.slug ? { slug: updateTagDto.slug } : {},
              ].filter((obj) => Object.keys(obj).length > 0),
            },
          ],
        },
      });

      if (conflict) {
        if (conflict.name === updateTagDto.name) {
          throw new ConflictException(
            `Tag với tên "${updateTagDto.name}" đã tồn tại`,
          );
        }
        if (conflict.slug === updateTagDto.slug) {
          throw new ConflictException(
            `Tag với slug "${updateTagDto.slug}" đã tồn tại`,
          );
        }
      }
    }

    const { aiMeaning, excludedTagIds, ...data } = updateTagDto;
    return writeClassification(this.prisma, async (tx) => {
      const tag = await tx.tag.update({ where: { id }, data });
      // Omitted fields stay as they are, for clients that do not know them.
      if (typeof aiMeaning === 'string')
        await saveMeaning(tx, { tagId: id }, aiMeaning);
      if (excludedTagIds) await saveExclusions(tx, id, excludedTagIds);
      return tag;
    });
  }

  async aiGuidance(id: string) {
    const [meaning, excludedTagIds] = await Promise.all([
      readMeaning(this.prisma, { tagId: id }),
      readExclusions(this.prisma, id),
    ]);
    return { meaning, excludedTagIds };
  }

  remove(id: string, usageVersion: string) {
    return deleteUnusedLabel(this.prisma, 'tag', id, usageVersion);
  }

  checkUsage(id: string) {
    return previewLabelUsage(this.prisma, 'tag', id);
  }

  async bulkRemoveFromAlbums(id: string, usageVersion: string) {
    const removed = await removeDirectAssignments(
      this.prisma,
      'tag',
      id,
      usageVersion,
    );
    if (removed) this.recommendations.clearCache();
    return {
      removed,
      message: `Đã gỡ thẻ khỏi ${removed} bộ ảnh`,
    };
  }

  async getAlbumsBySlug(slug: string, params: QueryTagAlbumsDto) {
    const tag = await this.prisma.tag.findUnique({
      where: { slug },
      select: {
        id: true,
        name: true,
        slug: true,
        description: true,
      },
    });

    if (!tag) {
      throw new NotFoundException(`Tag với slug "${slug}" không tồn tại`);
    }

    const { limit = 20, offset = 0 } = params;

    const orderBy = [
      { isFeatured: 'desc' as const },
      { featuredOrder: 'asc' as const },
      { viewCount: 'desc' as const },
      { publishedAt: 'desc' as const },
      { createdAt: 'desc' as const },
      { id: 'desc' as const },
    ];

    const primaryWhere = {
      ...publicAlbum,
      tags: {
        some: {
          tag: {
            slug,
          },
        },
      },
    };

    const fallbackWhereBase = {
      ...publicAlbum,
      tags: {
        none: {
          tag: {
            slug,
          },
        },
      },
    };

    const primaryCount = await this.prisma.album.count({ where: primaryWhere });
    let fallbackCount: number | null = null;

    const primaryAlbums =
      offset < primaryCount
        ? await this.prisma.album.findMany({
            where: primaryWhere,
            orderBy,
            skip: offset,
            take: Math.min(limit, primaryCount - offset),
            include: publicAlbumListInclude,
          })
        : [];

    const seenIds = new Set(primaryAlbums.map((album) => album.id));
    const collected = primaryAlbums.length;

    const fallbackAlbums: typeof primaryAlbums = [];

    if (collected < limit) {
      const fallbackOffset = Math.max(0, offset + collected - primaryCount);
      const fallbackTake = limit - collected;

      fallbackCount = await this.prisma.album.count({
        where: fallbackWhereBase,
      });

      if (fallbackTake > 0 && fallbackOffset < fallbackCount) {
        const fallbackRaw = await this.prisma.album.findMany({
          where: {
            ...fallbackWhereBase,
            id: {
              notIn: Array.from(seenIds),
            },
          },
          orderBy,
          skip: fallbackOffset,
          take: fallbackTake + seenIds.size,
          include: publicAlbumListInclude,
        });

        for (const album of fallbackRaw) {
          if (seenIds.has(album.id)) {
            continue;
          }
          seenIds.add(album.id);
          fallbackAlbums.push(album);
          if (fallbackAlbums.length >= fallbackTake) {
            break;
          }
        }
      }
    }

    if (fallbackCount === null && offset + collected >= primaryCount) {
      fallbackCount = await this.prisma.album.count({
        where: fallbackWhereBase,
      });
    }

    const combined = [...primaryAlbums, ...fallbackAlbums];
    const totalFetched = combined.length;
    const totalPrimary = primaryCount;
    const totalFallback = fallbackCount ?? 0;
    const totalAvailable = totalPrimary + totalFallback;
    const nextOffset = offset + totalFetched;
    const hasMore = nextOffset < totalAvailable;
    const locale = params.locale ?? 'vi';
    const [[localizedTag], data] = await Promise.all([
      localizePublicTags(this.prisma, locale, [tag]),
      localizePublicAlbums(
        this.prisma,
        locale,
        combined.map((album) => this.albumsService.presentPublicAlbum(album)),
      ),
    ]);

    return {
      tag: localizedTag,
      data,
      pagination: {
        limit,
        offset,
        nextOffset: hasMore ? nextOffset : null,
        hasMore,
        totalPrimary,
        totalFallback,
      },
    };
  }
}
