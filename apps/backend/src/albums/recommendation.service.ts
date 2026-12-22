import type { PublicLocale } from '@ndt/types';
import { localizePublicAlbums } from '../content-translations/public-content';
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ImagePresenterService } from '../images/image-presenter.service';
import type { Prisma, Tag } from '@prisma/client';
import {
  isAlbumCover,
  presentAlbumCategories,
  publicAlbum,
  publicAlbumListInclude,
} from './public-album';

const recommendationInclude = {
  ...publicAlbumListInclude,
  categories: {
    ...publicAlbumListInclude.categories,
    select: {
      ...publicAlbumListInclude.categories.select,
      category: { include: { parent: { select: { slug: true } } } },
    },
  },
} satisfies Prisma.AlbumInclude;

type RecommendationAlbum = Prisma.AlbumGetPayload<{
  include: typeof recommendationInclude;
}>;
type RankingTag = Tag & { type?: string };

type RecommendationBucket = 'direct' | 'adjacent' | 'discovery';

interface ScoredAlbum {
  album: RecommendationAlbum;
  score: number;
  bucket: RecommendationBucket;
}

interface CachedRecommendations {
  ids: string[];
  timestamp: number;
}

@Injectable()
export class RecommendationService {
  private readonly logger = new Logger(RecommendationService.name);
  private readonly cache = new Map<string, CachedRecommendations>();
  private readonly CACHE_TTL = 10 * 60 * 1000;
  private readonly DISPLAY_LIMIT = 8;

  constructor(
    private readonly prisma: PrismaService,
    private readonly imagePresenter: ImagePresenterService,
  ) {}

  /**
   * Get related albums using category-aware buckets and weekly rotation.
   * The public page renders the first eight items; extra items preserve the
   * existing twelve-item API response for other consumers.
   */
  async getRelatedAlbums(
    albumSlug: string,
    limit: number = 12,
    locale: PublicLocale = 'vi',
  ) {
    const rotationKey = this.getRotationKey();
    const currentAlbum = await this.prisma.album.findUnique({
      where: { slug: albumSlug, ...publicAlbum },
      include: recommendationInclude,
    });

    if (!currentAlbum) {
      return [];
    }

    // Cache only the ranking. Edits on another instance cannot invalidate this
    // process's cache, so resolve visibility and covers on every request.
    const cacheKey = `${currentAlbum.id}:${rotationKey}:${limit}`;
    const cached = this.cache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < this.CACHE_TTL) {
      const visible = await this.prisma.album.findMany({
        where: { ...publicAlbum, id: { in: cached.ids } },
        include: recommendationInclude,
      });
      const byId = new Map(visible.map((album) => [album.id, album]));
      const ordered = cached.ids
        .map((id) => byId.get(id))
        .filter((album) => album !== undefined);
      if (ordered.length === cached.ids.length) {
        const result = ordered.map((album) =>
          this.presentRecommendation(album),
        );
        return localizePublicAlbums(this.prisma, locale, result);
      }
      // A hidden or removed album leaves a gap. Rank the remaining pool again.
    }

    const candidates = await this.prisma.album.findMany({
      where: {
        ...publicAlbum,
        id: { not: currentAlbum.id },
      },
      include: recommendationInclude,
      orderBy: [{ publishedAt: 'desc' }, { id: 'asc' }],
    });

    const scoredAlbums = candidates.map((candidate) =>
      this.scoreCandidate(currentAlbum, candidate),
    );
    const recommendations = this.buildRecommendations(
      scoredAlbums,
      limit,
      `${currentAlbum.id}:${rotationKey}`,
    );
    const result = recommendations.map(({ album }) =>
      this.presentRecommendation(album),
    );

    this.cache.set(cacheKey, {
      ids: result.map(({ id }) => id),
      timestamp: Date.now(),
    });

    return localizePublicAlbums(this.prisma, locale, result);
  }

  private buildRecommendations(
    scoredAlbums: ScoredAlbum[],
    limit: number,
    rotationSeed: string,
  ): ScoredAlbum[] {
    const requestedLimit = Math.max(0, limit);
    const visibleLimit = Math.min(this.DISPLAY_LIMIT, requestedLimit);

    if (visibleLimit === 0) {
      return [];
    }

    const directQuota = Math.min(4, visibleLimit);
    const adjacentQuota = Math.min(2, Math.max(0, visibleLimit - directQuota));
    const discoveryQuota = Math.max(
      0,
      visibleLimit - directQuota - adjacentQuota,
    );

    const direct = this.selectFromBucket(
      scoredAlbums.filter((item) => item.bucket === 'direct'),
      directQuota,
      `${rotationSeed}:direct`,
    );
    const adjacent = this.selectFromBucket(
      scoredAlbums.filter((item) => item.bucket === 'adjacent'),
      adjacentQuota,
      `${rotationSeed}:adjacent`,
    );
    const discovery = this.selectDiscovery(
      scoredAlbums.filter((item) => item.bucket === 'discovery'),
      discoveryQuota,
      rotationSeed,
    );

    const visible = this.interleaveBuckets(
      direct,
      adjacent,
      discovery,
      visibleLimit,
    );
    this.fillFromRemaining(visible, scoredAlbums, visibleLimit, rotationSeed);

    if (visible.length >= requestedLimit) {
      return visible.slice(0, requestedLimit);
    }

    const usedIds = new Set(visible.map((item) => item.album.id));
    const remaining = scoredAlbums.filter(
      (item) => !usedIds.has(item.album.id),
    );
    const extras = this.selectAdditional(
      remaining,
      requestedLimit - visible.length,
      `${rotationSeed}:extra`,
    );

    return [...visible, ...extras].slice(0, requestedLimit);
  }

  private selectFromBucket(
    candidates: ScoredAlbum[],
    count: number,
    rotationSeed: string,
  ): ScoredAlbum[] {
    if (count <= 0 || candidates.length === 0) {
      return [];
    }

    const ranked = [...candidates].sort((a, b) =>
      this.compareScoredAlbums(a, b),
    );
    const poolSize = Math.min(ranked.length, Math.max(count * 2, count + 3));
    const pool = ranked.slice(0, poolSize);

    return this.rotate(pool, count, this.hashSeed(rotationSeed));
  }

  private selectDiscovery(
    candidates: ScoredAlbum[],
    count: number,
    rotationSeed: string,
  ): ScoredAlbum[] {
    if (count <= 0 || candidates.length === 0) {
      return [];
    }

    const selected: ScoredAlbum[] = [];
    const featured = candidates.filter((item) => item.album.isFeatured);
    const featuredPick = this.selectFromBucket(
      featured,
      Math.min(1, count),
      `${rotationSeed}:featured`,
    );
    selected.push(...featuredPick);

    const usedIds = new Set(selected.map((item) => item.album.id));
    const nonFeatured = candidates.filter(
      (item) => !usedIds.has(item.album.id) && !item.album.isFeatured,
    );
    const fallbackPool = nonFeatured.length
      ? nonFeatured
      : candidates.filter((item) => !usedIds.has(item.album.id));
    const freshPopular = [...fallbackPool].sort((a, b) =>
      this.compareDiscoveryAlbums(a, b),
    );
    const remainingCount = count - selected.length;

    if (remainingCount > 0 && freshPopular.length > 0) {
      selected.push(freshPopular[0]);
      selected.push(
        ...this.rotate(
          freshPopular.slice(1),
          remainingCount - 1,
          this.hashSeed(`${rotationSeed}:fresh-popular`),
        ),
      );
    }

    return selected;
  }

  private interleaveBuckets(
    direct: ScoredAlbum[],
    adjacent: ScoredAlbum[],
    discovery: ScoredAlbum[],
    limit: number,
  ): ScoredAlbum[] {
    const pools: Record<RecommendationBucket, ScoredAlbum[]> = {
      direct: [...direct],
      adjacent: [...adjacent],
      discovery: [...discovery],
    };
    const pattern: RecommendationBucket[] = [
      'direct',
      'direct',
      'adjacent',
      'direct',
      'adjacent',
      'direct',
      'discovery',
      'discovery',
    ];
    const result: ScoredAlbum[] = [];

    for (const bucket of pattern) {
      const item = pools[bucket].shift();
      if (item) {
        result.push(item);
      }
    }

    for (const bucket of ['direct', 'adjacent', 'discovery'] as const) {
      while (result.length < limit && pools[bucket].length > 0) {
        result.push(pools[bucket].shift() as ScoredAlbum);
      }
    }

    return result;
  }

  private fillFromRemaining(
    selected: ScoredAlbum[],
    candidates: ScoredAlbum[],
    limit: number,
    rotationSeed: string,
  ) {
    if (selected.length >= limit) {
      return;
    }

    const usedIds = new Set(selected.map((item) => item.album.id));
    const remaining = candidates.filter((item) => !usedIds.has(item.album.id));
    const buckets: RecommendationBucket[] = ['direct', 'adjacent', 'discovery'];

    for (const bucket of buckets) {
      const available = remaining.filter((item) => item.bucket === bucket);
      const needed = limit - selected.length;
      if (needed <= 0) {
        break;
      }

      const picks = this.selectFromBucket(
        available,
        needed,
        `${rotationSeed}:fill:${bucket}`,
      );
      selected.push(...picks);
      picks.forEach((item) => usedIds.add(item.album.id));
    }
  }

  private selectAdditional(
    candidates: ScoredAlbum[],
    count: number,
    rotationSeed: string,
  ): ScoredAlbum[] {
    if (count <= 0 || candidates.length === 0) {
      return [];
    }

    const bucketOrder: Record<RecommendationBucket, number> = {
      direct: 0,
      adjacent: 1,
      discovery: 2,
    };
    const ranked = [...candidates].sort(
      (a, b) =>
        bucketOrder[a.bucket] - bucketOrder[b.bucket] ||
        this.compareScoredAlbums(a, b),
    );

    return this.rotate(ranked, count, this.hashSeed(rotationSeed));
  }

  private scoreCandidate(
    currentAlbum: RecommendationAlbum,
    candidate: RecommendationAlbum,
  ): ScoredAlbum {
    const currentCategorySlugs = this.getCategorySlugs(currentAlbum);
    const candidateCategorySlugs = this.getCategorySlugs(candidate);
    const currentTagsByType = this.groupTagsByType(this.getTags(currentAlbum));
    const candidateTagsByType = this.groupTagsByType(this.getTags(candidate));

    const categoryMatches = this.countMatches(
      currentCategorySlugs,
      candidateCategorySlugs,
    );
    const subCategoryMatches = this.countMatches(
      currentTagsByType.sub_category || [],
      candidateTagsByType.sub_category || [],
    );
    const mainCategoryMatches = this.countMatches(
      currentTagsByType.main_category || [],
      candidateTagsByType.main_category || [],
    );
    const styleMatches = this.countMatches(
      currentTagsByType.style || [],
      candidateTagsByType.style || [],
    );
    const locationMatches = this.countMatches(
      currentTagsByType.location || [],
      candidateTagsByType.location || [],
    );

    const score =
      categoryMatches * 100 +
      subCategoryMatches * 30 +
      mainCategoryMatches * 20 +
      styleMatches * 10 +
      locationMatches * 6;
    const hasDirectSignal =
      categoryMatches > 0 || subCategoryMatches > 0 || mainCategoryMatches > 0;
    const hasAdjacentSignal = styleMatches > 0 || locationMatches > 0;
    const bucket: RecommendationBucket = hasDirectSignal
      ? 'direct'
      : hasAdjacentSignal
        ? 'adjacent'
        : 'discovery';

    return { album: candidate, score, bucket };
  }

  private presentRecommendation(album: RecommendationAlbum) {
    return {
      id: album.id,
      title: album.title,
      slug: album.slug,
      ...presentAlbumCategories(album.categories),
      coverImage: isAlbumCover(album.id, album.coverImage)
        ? this.imagePresenter.presentImage(album.coverImage)
        : null,
      viewCount: album.viewCount,
      imageCount: album._count.images,
      tags: this.getTags(album).map((tag) => ({
        name: tag.name,
        slug: tag.slug,
        type: tag.type,
      })),
    };
  }

  private getTags(album: RecommendationAlbum): RankingTag[] {
    return (album.tags ?? [])
      .map(({ tag }) => tag)
      .filter((tag) => Boolean(tag?.slug));
  }

  private getCategorySlugs(album: RecommendationAlbum): string[] {
    const slugs = new Set<string>();
    for (const { category } of album.categories ?? []) {
      if (category?.slug) slugs.add(category.slug);
      if (category?.parent?.slug) slugs.add(category.parent.slug);
    }
    return [...slugs];
  }

  private groupTagsByType(tags: RankingTag[]) {
    return tags.reduce(
      (grouped, tag) => {
        const type = tag.type || 'style';
        if (!grouped[type]) {
          grouped[type] = [];
        }
        grouped[type].push(tag.slug);
        return grouped;
      },
      {} as Record<string, string[]>,
    );
  }

  private countMatches(first: string[], second: string[]): number {
    const secondSet = new Set(second);
    return first.filter((item) => secondSet.has(item)).length;
  }

  private compareScoredAlbums(first: ScoredAlbum, second: ScoredAlbum): number {
    return (
      second.score - first.score ||
      this.getTimestamp(second.album.publishedAt) -
        this.getTimestamp(first.album.publishedAt) ||
      (second.album.viewCount ?? 0) - (first.album.viewCount ?? 0) ||
      String(first.album.id).localeCompare(String(second.album.id))
    );
  }

  private compareDiscoveryAlbums(
    first: ScoredAlbum,
    second: ScoredAlbum,
  ): number {
    return (
      this.getTimestamp(second.album.publishedAt) -
        this.getTimestamp(first.album.publishedAt) ||
      (second.album.viewCount ?? 0) - (first.album.viewCount ?? 0) ||
      String(first.album.id).localeCompare(String(second.album.id))
    );
  }

  private rotate<T>(items: T[], count: number, seed: number): T[] {
    if (items.length === 0 || count <= 0) {
      return [];
    }

    const start = seed % items.length;
    const result: T[] = [];
    const take = Math.min(count, items.length);

    for (let index = 0; index < take; index += 1) {
      result.push(items[(start + index) % items.length]);
    }

    return result;
  }

  private getTimestamp(value: unknown): number {
    const timestamp =
      value instanceof Date
        ? value.getTime()
        : typeof value === 'string'
          ? Date.parse(value)
          : 0;
    return Number.isFinite(timestamp) ? timestamp : 0;
  }

  private getRotationKey(date = new Date(Date.now())): string {
    const thursday = new Date(
      Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
    );
    const day = thursday.getUTCDay() || 7;
    thursday.setUTCDate(thursday.getUTCDate() + 4 - day);

    const yearStart = new Date(Date.UTC(thursday.getUTCFullYear(), 0, 1));
    const week = Math.ceil(
      ((thursday.getTime() - yearStart.getTime()) / 86400000 + 1) / 7,
    );

    return `${thursday.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
  }

  private hashSeed(value: string): number {
    let hash = 2166136261;
    for (let index = 0; index < value.length; index += 1) {
      hash = Math.imul(hash ^ value.charCodeAt(index), 16777619);
    }
    return hash >>> 0;
  }

  /** Clear cached recommendations after album/category/tag changes. */
  clearCache() {
    this.cache.clear();
  }
}
