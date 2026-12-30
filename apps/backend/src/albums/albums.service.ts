import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { BulkDeleteImagesDto } from '../images/dto/bulk-delete-images.dto';
import { MoveImagesDto } from '../images/dto/move-images.dto';
import { ImagePresenterService } from '../images/image-presenter.service';
import { ImagesService } from '../images/images.service';
import { StorageService } from '../images/storage.service';
import { UploadCleanupService } from '../images/upload-cleanup.service';
import { runSerializableWithRetry } from '../prisma/serializable-retry';
import { type Image as PrismaImage, Prisma } from '@prisma/client';
import {
  albumStatuses,
  CreateAlbumDto,
  normalizeAlbumStatus,
} from './dto/create-album.dto';
import { UpdateAlbumDto } from './dto/update-album.dto';
import { BulkTagsDto } from './dto/bulk-tags.dto';
import { preparePublication } from './album-publication';
import { lockAlbumGallery } from '../prisma/album-locks';
import { QueryAlbumsDto } from './dto/query-albums.dto';
import { SetCoverDto } from './dto/set-cover.dto';
import { RecommendationService } from './recommendation.service';
import { compareGalleryAlbums } from './gallery-sort';
import {
  assertPublicFilters,
  parseTagSlugs,
  publicSearchFilter,
  readGalleryFilters,
} from './gallery-filters';
import type { QueryGalleryFiltersDto } from './dto/query-gallery-filters.dto';
import {
  albumRelations,
  isAlbumCover,
  presentAlbumCategories,
  publicAlbum,
  publicAlbumListInclude,
  type PublicAlbumRow,
} from './public-album';
import { lockReviewLabels, writeClassification } from './album-label-locks';
import { buildCategoryAssignments } from './category-assignments';
import {
  classificationVersion,
  classificationChanges,
} from './album-classification';
import { addDailyStat } from '../stats/daily-stat';
import { localizePublicAlbums } from '../content-translations/public-content';
import type { PublicLocale } from '@ndt/types';
import { isAlbumDate } from '@ndt/types/album-input.cjs';

type AlbumWithRelations = Prisma.AlbumGetPayload<{
  include: typeof albumRelations;
}> & { images?: PrismaImage[]; _count?: { images: number } };

const adminAlbumInclude = {
  ...albumRelations,
  images: {
    where: { uploadStatus: 'completed' },
    orderBy: { orderIndex: 'asc' },
  },
} satisfies Prisma.AlbumInclude;

@Injectable()
export class AlbumsService {
  private readonly logger = new Logger(AlbumsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly uploadCleanup: UploadCleanupService,
    private readonly imagePresenter: ImagePresenterService,
    private readonly recommendationService: RecommendationService,
    private readonly imagesService: ImagesService,
  ) {}

  /**
   * Create a new album
   */
  async create(createAlbumDto: CreateAlbumDto) {
    const { tagSlugs, categoryIds, ...albumData } = createAlbumDto;
    const sanitizedAlbumData = this.sanitizeAlbumPayload(albumData);
    if (sanitizedAlbumData.status === 'published') {
      throw new BadRequestException({
        statusCode: 400,
        code: 'album_not_publishable',
        message:
          'A new album must be created as draft before images and a cover can be added',
      });
    }

    // Generate slug if not provided
    const slug = createAlbumDto.slug || this.generateSlug(createAlbumDto.title);

    // Check if slug already exists
    const existing = await this.prisma.album.findUnique({
      where: { slug },
    });

    if (existing) {
      throw new ConflictException(`Album with slug "${slug}" already exists`);
    }

    const album = await writeClassification(this.prisma, async (tx) => {
      const tags = tagSlugs?.length
        ? await tx.tag.findMany({
            where: { slug: { in: tagSlugs } },
            select: { id: true },
          })
        : [];
      if (tags.length !== (tagSlugs?.length ?? 0)) {
        throw new BadRequestException('Tags not found or duplicated');
      }
      const categories = await buildCategoryAssignments(tx, categoryIds);
      return tx.album.create({
        data: {
          ...sanitizedAlbumData,
          slug,
          publishedAt: null,
          tags: tags.length
            ? { create: tags.map(({ id: tagId }) => ({ tagId })) }
            : undefined,
          categories: categories.length ? { create: categories } : undefined,
        },
        include: albumRelations,
      });
    });

    this.logger.log(`Album created: ${album.id}`);
    this.recommendationService.clearCache();
    return this.presentAlbum(album, { includeVersion: true });
  }

  /**
   * Find albums with filtering and pagination
   */
  async findAll(query: QueryAlbumsDto) {
    this.validatePublicPagination(query);
    assertPublicFilters(query);
    if (query.status && query.status !== 'published') {
      throw new BadRequestException('Public album status must be published');
    }
    const page = await this.findVisibleAlbums(query, true);
    return {
      ...page,
      data: await localizePublicAlbums(
        this.prisma,
        query.locale ?? 'vi',
        page.data,
      ),
    };
  }

  getGalleryFilters(query: QueryGalleryFiltersDto) {
    assertPublicFilters(query);
    return readGalleryFilters(this.prisma, query);
  }

  private validatePublicPagination(query: QueryAlbumsDto) {
    if (query.page === undefined) return;

    if (
      typeof query.page !== 'number' ||
      !Number.isInteger(query.page) ||
      query.page < 1
    ) {
      throw new BadRequestException({
        statusCode: 400,
        code: 'invalid_page',
        message: 'Page must be a positive integer',
      });
    }

    if (query.cursor !== undefined) {
      throw new BadRequestException({
        statusCode: 400,
        code: 'page_cursor_conflict',
        message: 'Page and cursor cannot be used together',
      });
    }
  }

  private async findVisibleAlbums(query: QueryAlbumsDto, publicOnly: boolean) {
    const {
      status,
      category,
      tag,
      untagged,
      isFeatured,
      ids,
      limit,
      page,
      cursor,
      sortBy,
      search,
    } = query;

    const filters: Prisma.AlbumWhereInput[] = publicOnly
      ? [publicAlbum]
      : [{ deleteStatus: 'active' }];
    if (!publicOnly && status && status !== 'all') {
      filters.push({ status });
    }

    if (category) {
      filters.push({
        categories: {
          some: {
            category: {
              OR: [{ id: category }, { slug: category }],
            },
          },
        },
      });
    }

    if (typeof isFeatured === 'boolean') {
      filters.push({ isFeatured });
    }

    for (const slug of parseTagSlugs(tag)) {
      filters.push({ tags: { some: { tag: { slug } } } });
    }

    // A visitor's saved albums. An empty list must match nothing, not everything.
    if (publicOnly && ids !== undefined) {
      const wanted = [...new Set(ids.split(',').filter(Boolean))];
      if (wanted.length > 50) {
        throw new BadRequestException('Ask for at most 50 albums');
      }
      filters.push({ id: { in: wanted } });
    }

    if (!publicOnly && untagged) {
      filters.push({ tags: { none: {} } });
    }

    if (publicOnly) {
      filters.push(
        ...(await publicSearchFilter(this.prisma, search, query.locale)),
      );
    } else if (search) {
      const term = search.trim();
      if (term) {
        const contains = {
          contains: term,
          mode: 'insensitive' as const,
        };

        filters.push({
          OR: [
            { title: contains },
            { slug: contains },
            {
              categories: {
                some: {
                  category: {
                    OR: [{ name: contains }, { slug: contains }],
                  },
                },
              },
            },
            {
              tags: {
                some: {
                  tag: {
                    OR: [{ name: contains }, { slug: contains }],
                  },
                },
              },
            },
          ],
        });
      }
    }

    const where: Prisma.AlbumWhereInput | undefined =
      filters.length === 0
        ? undefined
        : filters.length === 1
          ? filters[0]
          : { AND: filters };

    const limitValue = Math.min(Math.max(limit ?? 20, 1), 50);
    const adminPage = !publicOnly
      ? Math.max(Math.floor(page ?? 1), 1)
      : undefined;

    if (sortBy === 'gallery' && publicOnly) {
      const readPage = () =>
        this.readGalleryPage(where, limitValue, page, cursor);
      let gallery = await readPage();
      // A concurrent edit can hide a selected row. Refill once, then return
      // only the eligible rows even if the gallery is still changing.
      if (gallery.missing > 0) gallery = await readPage();
      const { data, hasMore } = gallery;

      // Visitors are not told how many albums or pages there are.
      return {
        data: data.map((album) => this.presentPublicAlbum(album)),
        pagination: {
          hasMore,
          nextCursor: hasMore ? data[data.length - 1].id : null,
          limit: limitValue,
          ...(page !== undefined && { page }),
        },
      };
    }

    const orderBy = this.getAlbumOrderBy(sortBy);
    const cursorFilter =
      publicOnly && cursor ? this.getCursorFilter(sortBy, cursor) : null;
    const queryWhere = cursorFilter
      ? where
        ? { AND: [where, cursorFilter] }
        : cursorFilter
      : where;

    let albums: PublicAlbumRow[];
    let total: number | undefined;
    if (adminPage !== undefined) {
      [albums, total] = await Promise.all([
        this.prisma.album.findMany({
          where: queryWhere,
          orderBy,
          skip: (adminPage - 1) * limitValue,
          take: limitValue,
          include: { ...albumRelations, _count: { select: { images: true } } },
        }),
        this.prisma.album.count({ where }),
      ]);
    } else {
      albums = await this.prisma.album.findMany({
        where: queryWhere,
        orderBy,
        take: limitValue + 1,
        include: publicAlbumListInclude,
      });
    }

    const hasMore =
      adminPage !== undefined
        ? adminPage * limitValue < (total ?? 0)
        : albums.length > limitValue;
    const data =
      adminPage !== undefined || !hasMore
        ? albums
        : albums.slice(0, limitValue);
    const nextCursor =
      adminPage !== undefined || !hasMore
        ? null
        : this.encodeAlbumCursor(data[data.length - 1], sortBy);
    const pagination: Record<string, unknown> = {
      hasMore,
      nextCursor,
      limit: limitValue,
    };
    if (adminPage !== undefined) {
      pagination.page = adminPage;
      pagination.total = total ?? 0;
      pagination.totalPages = Math.ceil((total ?? 0) / limitValue);
    }

    return {
      data: data.map((album) =>
        publicOnly ? this.presentPublicAlbum(album) : this.presentAlbum(album),
      ),
      pagination,
    };
  }

  private async readGalleryPage(
    where: Prisma.AlbumWhereInput,
    limit: number,
    page?: number,
    cursor?: string,
  ) {
    const candidates = await this.prisma.album.findMany({
      where,
      select: {
        id: true,
        isFeatured: true,
        featuredOrder: true,
        shootDate: true,
        publishedAt: true,
        createdAt: true,
        categories: { select: { category: { select: { slug: true } } } },
      },
    });
    const sorted = [...candidates].sort(compareGalleryAlbums);
    const start =
      page !== undefined
        ? (page - 1) * limit
        : cursor
          ? sorted.findIndex(({ id }) => id === cursor) + 1
          : 0;
    const ids = sorted.slice(start, start + limit).map(({ id }) => id);
    const rows: PublicAlbumRow[] = ids.length
      ? await this.prisma.album.findMany({
          where: { ...where, id: { in: ids } },
          include: publicAlbumListInclude,
        })
      : [];
    const byId = new Map(rows.map((album) => [album.id, album]));
    const data = ids
      .map((id) => byId.get(id))
      .filter((album) => album !== undefined);
    const missing = ids.length - data.length;
    return {
      data,
      missing,
      hasMore: data.length > 0 && sorted.length > start + limit,
    };
  }

  private getAlbumOrderBy(
    sortBy: QueryAlbumsDto['sortBy'],
  ): Prisma.AlbumOrderByWithRelationInput[] {
    switch (sortBy) {
      case 'oldest':
        return [{ publishedAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }];
      case 'popular':
        return [{ viewCount: 'desc' }, { publishedAt: 'desc' }, { id: 'desc' }];
      case 'featured':
        return [
          { isFeatured: 'desc' },
          { featuredOrder: 'desc' },
          { publishedAt: 'desc' },
          { id: 'desc' },
        ];
      case 'newest':
      default:
        return [{ publishedAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }];
    }
  }

  private encodeAlbumCursor(
    album: AlbumWithRelations,
    sortBy: QueryAlbumsDto['sortBy'],
  ) {
    const payload = {
      sortBy: sortBy ?? 'newest',
      id: album.id,
      publishedAt:
        album.publishedAt?.toISOString?.() ?? album.publishedAt ?? null,
      createdAt: album.createdAt.toISOString?.() ?? album.createdAt,
      viewCount: album.viewCount,
      isFeatured: album.isFeatured,
      featuredOrder: album.featuredOrder,
    };
    return Buffer.from(JSON.stringify(payload)).toString('base64url');
  }

  private getCursorFilter(
    sortBy: QueryAlbumsDto['sortBy'],
    cursor: string,
  ): Prisma.AlbumWhereInput | null {
    let payload: Record<string, any>;
    try {
      payload = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    } catch {
      return { id: { lt: cursor } };
    }

    if (payload.sortBy !== (sortBy ?? 'newest')) {
      return { id: { lt: payload.id ?? cursor } };
    }

    const fields =
      sortBy === 'oldest'
        ? [
            ['publishedAt', 'asc'],
            ['createdAt', 'asc'],
            ['id', 'asc'],
          ]
        : sortBy === 'popular'
          ? [
              ['viewCount', 'desc'],
              ['publishedAt', 'desc'],
              ['id', 'desc'],
            ]
          : sortBy === 'featured'
            ? [
                ['isFeatured', 'desc'],
                ['featuredOrder', 'desc'],
                ['publishedAt', 'desc'],
                ['id', 'desc'],
              ]
            : [
                ['publishedAt', 'desc'],
                ['createdAt', 'desc'],
                ['id', 'desc'],
              ];
    const clauses = fields.map(([field, direction], index) => {
      const equals = Object.fromEntries(
        fields
          .slice(0, index)
          .map(([previousField]) => [
            previousField,
            this.deserializeCursorValue(previousField, payload[previousField]),
          ]),
      );
      const value = this.deserializeCursorValue(field, payload[field]);
      if (value == null && field !== 'id') return null;
      return {
        ...equals,
        [field]: {
          [direction === 'desc' ? 'lt' : 'gt']: value,
        },
      };
    });
    return { OR: clauses.filter(Boolean) as Prisma.AlbumWhereInput[] };
  }

  private deserializeCursorValue(field: string, value: unknown) {
    if (value != null && ['publishedAt', 'createdAt'].includes(field)) {
      return new Date(String(value));
    }
    return value;
  }

  /**
   * Find album by slug
   * Reads only — view count is incremented by the dedicated `incrementView`
   * endpoint (`POST /albums/:slug/view`) so prefetch/SSR metadata requests
   * don't double-count.
   */
  async findBySlug(slug: string, locale: PublicLocale = 'vi') {
    const album = await this.prisma.album.findUnique({
      where: { slug, ...publicAlbum },
      include: publicAlbumListInclude,
    });

    if (!album) {
      throw new NotFoundException('Album not found');
    }

    const [result] = await localizePublicAlbums(this.prisma, locale, [
      this.presentPublicAlbum(album, { detail: true }),
    ]);
    return result;
  }

  /**
   * Increment an album's view count by 1.
   * Called once per real page view from the client. Single guarded write:
   * the where-clause (slug + published + active) prevents incrementing a
   * draft/soft-deleted album (no TOCTOU window), and the write is awaited so
   * the caller gets a non-2xx signal on DB failure.
   */
  async incrementView(slug: string): Promise<void> {
    const result = await this.prisma.album.updateMany({
      where: { slug, ...publicAlbum },
      data: { viewCount: { increment: 1 } },
    });

    if (result.count === 0) {
      // Album missing, draft, or soft-deleted: no-op. Don't leak existence.
      return;
    }

    // The total above is already saved; the daily figure must not fail the view.
    try {
      await addDailyStat(this.prisma, 'view', slug);
    } catch (error) {
      // Only the code: messages can quote values from the request.
      const code =
        error instanceof Prisma.PrismaClientKnownRequestError
          ? error.code
          : 'unknown';
      this.logger.warn(`Daily view count not recorded (${code})`);
    }
  }

  async findAdminById(id: string) {
    const album = await this.prisma.album.findUnique({
      where: { id },
      include: adminAlbumInclude,
    });
    if (!album) throw new NotFoundException('Album not found');
    return this.presentAlbum(album, { includeVersion: true });
  }

  async findAdminBySlug(slug: string) {
    const album = await this.prisma.album.findUnique({
      where: { slug },
      include: adminAlbumInclude,
    });
    if (!album) throw new NotFoundException('Album not found');
    return this.presentAlbum(album, { includeVersion: true });
  }

  async findAdminAll(query: QueryAlbumsDto = {} as any) {
    return this.findVisibleAlbums(query, false);
  }

  // New admin fields must never become public just because Prisma returns them.
  presentPublicAlbum(album: PublicAlbumRow, { detail = false } = {}) {
    const coverImage = isAlbumCover(album.id, album.coverImage)
      ? this.imagePresenter.presentImage(album.coverImage)
      : null;
    return {
      id: album.id,
      title: album.title,
      slug: album.slug,
      description: album.description,
      shootDate: album.shootDate,
      status: album.status,
      publishedAt: album.publishedAt,
      isFeatured: album.isFeatured,
      featuredOrder: album.featuredOrder,
      metaTitle: album.metaTitle ?? null,
      metaDescription: album.metaDescription ?? null,
      viewCount: album.viewCount,
      imageCount: album._count.images,
      createdAt: album.createdAt,
      updatedAt: album.updatedAt,
      coverImageId: coverImage?.id ?? null,
      coverImage,
      ...presentAlbumCategories(album.categories),
      tags: (album.tags ?? []).map(({ albumId, tagId, tag }) => ({
        albumId,
        tagId,
        tag: {
          id: tag.id,
          slug: tag.slug,
          name: tag.name,
          description: tag.description,
        },
      })),
      ...(!detail && { _count: { images: album._count.images } }),
    };
  }

  /**
   * Update album
   */
  async update(id: string, updateAlbumDto: UpdateAlbumDto) {
    const album = await this.prisma.album.findUnique({
      where: { id },
    });

    if (!album) {
      throw new NotFoundException('Album not found');
    }

    // Handle slug update
    if (updateAlbumDto.slug && updateAlbumDto.slug !== album.slug) {
      const existing = await this.prisma.album.findUnique({
        where: { slug: updateAlbumDto.slug },
      });

      if (existing) {
        throw new ConflictException(
          `Album with slug "${updateAlbumDto.slug}" already exists`,
        );
      }
    }

    const {
      tagSlugs,
      categoryIds,
      classificationVersion: expectedVersion,
      ...albumData
    } = updateAlbumDto;
    const sanitizedAlbumData = this.sanitizeAlbumPayload(albumData);
    const changingLabels = tagSlugs !== undefined || categoryIds !== undefined;
    const { status } = sanitizedAlbumData;
    const changingPublication =
      status === 'published' || status === 'scheduled';
    const updated =
      changingPublication || changingLabels
        ? await writeClassification(this.prisma, async (tx) => {
            const publishedAt = await preparePublication(tx, id, status);
            const links = await classificationChanges(tx, id, {
              tagSlugs,
              categoryIds,
              classificationVersion: expectedVersion,
            });
            return tx.album.update({
              where: { id },
              data: { ...sanitizedAlbumData, ...links, publishedAt },
              include: adminAlbumInclude,
            });
          })
        : await this.prisma.album.update({
            where: { id },
            data: sanitizedAlbumData,
            include: adminAlbumInclude,
          });
    this.logger.log(`Album updated: ${id}`);
    // Album visibility/tags/categories may have changed; invalidate related-album cache.
    this.recommendationService.clearCache();
    return this.presentAlbum(updated, { includeVersion: true });
  }

  /**
   * Add or remove one tag on several albums, all or nothing. Their other
   * labels are not touched. Returns the albums that really changed.
   */
  async bulkTags({ albumIds, tagId, action }: BulkTagsDto) {
    const changedIds = await writeClassification(this.prisma, async (tx) => {
      // Tag first, then albums in one order, so that writers cannot deadlock.
      await lockReviewLabels(tx, [{ tagId, categoryId: null }]);
      if (!(await tx.tag.count({ where: { id: tagId } }))) {
        throw new NotFoundException(
          'Thẻ này vừa bị xóa. Tải lại trang rồi chọn lại.',
        );
      }
      const albums = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Album"
        WHERE id IN (${Prisma.join(albumIds)}) AND "deleteStatus" = 'active'
        ORDER BY id FOR NO KEY UPDATE
      `;
      if (albums.length !== albumIds.length) {
        throw new NotFoundException(
          'Có bộ ảnh vừa bị xóa nên chưa thay đổi gì. Tải lại trang rồi chọn lại.',
        );
      }
      const links = await tx.albumTag.findMany({
        where: { tagId, albumId: { in: albumIds } },
        select: { albumId: true },
      });
      const linked = new Set(links.map(({ albumId }) => albumId));
      const changed = albumIds.filter(
        (id) => linked.has(id) === (action === 'remove'),
      );
      if (!changed.length) return changed;
      if (action === 'add') {
        await tx.albumTag.createMany({
          data: changed.map((albumId) => ({ albumId, tagId })),
        });
      } else {
        await tx.albumTag.deleteMany({
          where: { tagId, albumId: { in: changed } },
        });
      }
      await tx.album.updateMany({
        where: { id: { in: changed } },
        data: { updatedAt: new Date() },
      });
      return changed;
    });
    if (changedIds.length) this.recommendationService.clearCache();
    return changedIds;
  }

  async bulkDeleteImages(id: string, dto: BulkDeleteImagesDto) {
    await this.imagesService.removeMany(id, dto);
    return this.findAdminById(id);
  }

  async moveImages(id: string, dto: MoveImagesDto) {
    await this.imagesService.moveMany(id, dto);
    this.recommendationService.clearCache();
    return this.findAdminById(id);
  }

  /**
   * Delete album and all its images
   */
  async remove(id: string) {
    const lock = await this.prisma.album.updateMany({
      where: { id, deleteStatus: 'active' },
      data: { deleteStatus: 'deleting', deleteStartedAt: new Date() },
    });
    if (lock.count === 0) {
      const persisted = await this.prisma.album.findUnique({
        where: { id },
        select: { deleteStatus: true },
      });
      if (!persisted) throw new NotFoundException('Album not found');
      if (persisted.deleteStatus !== 'deleting') {
        throw new ConflictException('Album deletion is already in progress');
      }
    }
    await this.uploadCleanup.cleanupExpired(id);
    const imagesDeleted = await runSerializableWithRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          const album = await tx.album.findUnique({
            where: { id },
            include: {
              images: { where: { r2ObjectKey: { not: null } } },
            },
          });
          if (!album) throw new NotFoundException('Album not found');

          const activeUploads = await tx.imageUpload.count({
            where: {
              albumId: id,
              status: { in: ['pending', 'finalizing'] },
            },
          });
          const pendingPromotions = await tx.imageUploadPromotion.count({
            where: {
              albumId: id,
              disposition: { in: ['pending', 'cleanup_required'] },
            },
          });
          if (activeUploads > 0 || pendingPromotions > 0) {
            throw new ConflictException({
              statusCode: 409,
              code: 'album_cleanup_pending',
              message: 'Album cleanup is still pending',
            });
          }

          for (const image of album.images) {
            if (!image.r2ObjectKey) continue;
            await this.imagesService.queueImageDeletion(tx, image);
          }
          await tx.album.update({
            where: { id },
            data: { deleteStatus: 'deleted' },
          });
          return album.images.length;
        },
        { isolationLevel: 'Serializable' },
      ),
    );

    this.logger.log(`Album deleted: ${id} (${imagesDeleted} images removed)`);
    // Album is gone from public lists; invalidate related-album cache so it
    // stops appearing in "explore more" across all albums.
    this.recommendationService.clearCache();
    return {
      message: 'Album deleted successfully',
      imagesDeleted,
    };
  }

  /**
   * Set cover image
   */
  async setCover(id: string, { imageId }: SetCoverDto) {
    const updated = await runSerializableWithRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          await lockAlbumGallery(tx, id);
          await tx.$executeRaw`SELECT id FROM "Album" WHERE id = ${id} FOR UPDATE`;
          await tx.$executeRaw`SELECT id FROM "Image" WHERE id = ${imageId} FOR SHARE`;
          const album = await tx.album.findUnique({
            where: { id },
            select: { deleteStatus: true },
          });
          if (!album) throw new NotFoundException('Album not found');
          if (album.deleteStatus !== 'active') {
            throw new ConflictException({ code: 'album_inactive' });
          }
          const image = await tx.image.findUnique({
            where: { id: imageId },
            select: { albumId: true, uploadStatus: true },
          });
          if (!image) throw new NotFoundException('Image not found');
          if (!isAlbumCover(id, image)) {
            throw new BadRequestException(
              'Cover must be a completed image from this album',
            );
          }
          return tx.album.update({
            where: { id },
            data: { coverImageId: imageId },
            include: adminAlbumInclude,
          });
        },
        { isolationLevel: 'ReadCommitted' },
      ),
    );

    this.recommendationService.clearCache();
    return this.presentAlbum(updated);
  }

  /**
   * Toggle featured status
   */
  async toggleFeatured(id: string) {
    const album = await this.prisma.album.findUnique({
      where: { id },
    });

    if (!album) {
      throw new NotFoundException('Album not found');
    }

    // If making featured, get the next order number
    let featuredOrder = album.featuredOrder;
    if (!album.isFeatured) {
      const lastFeatured = await this.prisma.album.findFirst({
        where: { isFeatured: true },
        orderBy: { featuredOrder: 'desc' },
      });
      featuredOrder = (lastFeatured?.featuredOrder ?? 0) + 1;
    } else {
      featuredOrder = null;
    }

    const updated = await this.prisma.album.update({
      where: { id },
      data: {
        isFeatured: !album.isFeatured,
        featuredOrder,
      },
      include: albumRelations,
    });

    return this.presentAlbum(updated);
  }

  private sanitizeAlbumPayload<T extends Partial<CreateAlbumDto>>(data: T) {
    const { shootDate, ...sanitized } = data;
    // In a PATCH an omitted field preserves its value. A cleared input must
    // reach Prisma as null, including requests from older forms sending ''.
    for (const field of [
      'description',
      'metaTitle',
      'metaDescription',
      'googleDriveLink',
    ] as const) {
      const value = sanitized[field];
      if (typeof value === 'string') sanitized[field] = value.trim() || null;
    }

    if ('slug' in sanitized && typeof sanitized.slug === 'string') {
      sanitized.slug = sanitized.slug.trim();
      if (!sanitized.slug) {
        delete sanitized.slug;
      }
    }

    if (sanitized.status !== undefined) {
      const value = normalizeAlbumStatus(sanitized.status);
      const status = albumStatuses.find((allowed) => allowed === value);
      if (!status) {
        throw new BadRequestException('Invalid album status');
      }
      sanitized.status = status;
    }

    if (shootDate === undefined) return sanitized;
    if (
      shootDate === null ||
      (typeof shootDate === 'string' && !shootDate.trim())
    ) {
      return { ...sanitized, shootDate: null };
    }
    if (!isAlbumDate(shootDate))
      throw new BadRequestException('Invalid album shoot date');
    return { ...sanitized, shootDate: new Date(shootDate) };
  }

  async getDashboardStats() {
    const [totalAlbums, publishedAlbums, draftAlbums, aggregates] =
      await Promise.all([
        this.prisma.album.count({ where: { deleteStatus: 'active' } }),
        this.prisma.album.count({
          where: { status: 'published', deleteStatus: 'active' },
        }),
        this.prisma.album.count({
          where: { status: 'draft', deleteStatus: 'active' },
        }),
        this.prisma.album.aggregate({
          where: { deleteStatus: 'active' },
          _sum: {
            imageCount: true,
            viewCount: true,
          },
        }),
      ]);

    return {
      totalAlbums,
      publishedAlbums,
      draftAlbums,
      totalImages: aggregates._sum?.imageCount ?? 0,
      totalViews: aggregates._sum?.viewCount ?? 0,
    };
  }

  presentAlbum(album: AlbumWithRelations, { includeVersion = false } = {}) {
    const presentedImageRelations = {
      ...(Object.prototype.hasOwnProperty.call(album, 'coverImage')
        ? {
            coverImage: album.coverImage
              ? this.imagePresenter.presentImage(album.coverImage)
              : album.coverImage,
          }
        : {}),
      ...(Object.prototype.hasOwnProperty.call(album, 'images')
        ? {
            images: Array.isArray(album.images)
              ? album.images.map((image) =>
                  this.imagePresenter.presentImage(image),
                )
              : album.images,
          }
        : {}),
    };
    const { categories, classificationRevision, ...rest } = album;

    return {
      ...rest,
      ...presentedImageRelations,
      ...presentAlbumCategories(categories),
      ...(includeVersion && {
        classificationVersion: classificationVersion({
          classificationRevision,
          categories,
          tags: album.tags,
        }),
      }),
    };
  }

  /**
   * Generate URL-friendly slug from title
   */
  private generateSlug(title: string): string {
    return title
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '') // Remove diacritics
      .replace(/đ/g, 'd')
      .replace(/[^a-z0-9\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-');
  }
}
