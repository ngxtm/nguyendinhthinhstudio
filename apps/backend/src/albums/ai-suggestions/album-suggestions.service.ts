import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import sharp from 'sharp';
import { readLimited } from './response-body';
import { ImageUrlService } from '../../images/image-url.service';
import { PrismaService } from '../../prisma/prisma.service';
import { isAlbumCover, publicAlbum } from '../public-album';
import {
  albumAiConfig,
  classifyAlbum,
  draftMeaning,
  type Question,
} from './album-ai';
import { countCandidates, eligibleAlbums } from './album-candidates';
import type {
  DraftMeaning,
  ListSuggestionCandidates,
  PreviewSuggestions,
  SuggestionTarget,
} from './suggestions.dto';

// Clef Flash accepts 64 questions. Keep the same batch if Luna fails.
const PAGE_SIZE = 32;
const MAX_ACTIVE_PREVIEWS = 2;
const PHOTO_SIZE = 640;
const MEANING_COVERS = 8;
const selectLabel = {
  id: true,
  name: true,
  slug: true,
  guidance: { select: { meaning: true } },
} as const;
type Label = { id: string; name: string; slug: string };
type ScoredLabel = Label & { score: number };
type AlbumPreview = {
  albumId: string;
  provider: string | null;
  model: string | null;
  reason?: string;
  fallbackReason?: string | null;
  reviewRequired: boolean;
  nextPage: number | null;
  tags: ScoredLabel[];
  categories: ScoredLabel[];
};
type ScanInput = {
  id: string;
  r2ObjectKey: string;
  label: string;
  meaning: string;
  checkLease: () => Promise<void>;
};

export function currentCover(
  { tagId, categoryId }: { tagId?: string; categoryId?: string },
  {
    albumId,
    coverImageId,
    coverKey,
  }: { albumId: string; coverImageId: string; coverKey: string },
) {
  return {
    ...publicAlbum,
    ...(tagId && {
      tags: {
        none: {
          OR: [
            { tagId },
            { tag: { exclusions: { some: { otherTagId: tagId } } } },
          ],
        },
      },
    }),
    ...(categoryId && { categories: { none: { categoryId } } }),
    id: albumId,
    coverImageId,
    coverImage: {
      is: { albumId, r2ObjectKey: coverKey, uploadStatus: 'completed' },
    },
  };
}

// Tags that already describe this album rule out the tags they exclude.
function missingTags(albumId: string) {
  return {
    albums: { none: { albumId } },
    exclusions: { none: { otherTag: { albums: { some: { albumId } } } } },
  } satisfies Prisma.TagWhereInput;
}

function splitGuidance(
  rows: (Label & { guidance: { meaning: string } | null })[],
) {
  return {
    labels: rows.map(({ id, name, slug }): Label => ({ id, name, slug })),
    meanings: rows.map(({ guidance }) => guidance?.meaning ?? ''),
  };
}

@Injectable()
export class AlbumSuggestionsService {
  private readonly activeAlbums = new Set<string>();
  private readonly activeDrafts = new Set<string>();

  constructor(
    private readonly db: PrismaService,
    private readonly imageUrl: ImageUrlService,
    private readonly config: ConfigService,
  ) {}

  async candidates({
    tagId,
    categoryId,
    cursor,
    limit,
    includeTotal,
  }: ListSuggestionCandidates) {
    if (Boolean(tagId) === Boolean(categoryId)) {
      throw new BadRequestException('Provide exactly one tagId or categoryId');
    }
    const label = tagId
      ? await this.db.tag.findUnique({
          where: { id: tagId },
          select: { id: true },
        })
      : await this.db.category.findUnique({
          where: { id: categoryId },
          select: { id: true },
        });
    if (!label) throw new NotFoundException('Label not found');
    const target = { tagId, categoryId };
    const page = this.db.$queryRaw<{ id: string; title: string }[]>`
      SELECT a."id", a."title" ${eligibleAlbums(target, cursor)}
      ORDER BY a."id" ASC LIMIT ${limit + 1}
    `;
    const [rows, count] = includeTotal
      ? await this.db.$transaction([page, countCandidates(this.db, target)], {
          isolationLevel: 'RepeatableRead',
        })
      : ([await page, undefined] as const);
    return {
      ...(count && { total: count[0].total }),
      items: rows.slice(0, limit),
      nextCursor: rows.length > limit ? rows[limit - 1].id : null,
    };
  }

  async preview(
    albumId: string,
    target: PreviewSuggestions,
    expected?: ScanInput,
  ) {
    const { tagId, categoryId, page } = target;
    if ((tagId && categoryId) || ((tagId || categoryId) && page !== 1)) {
      throw new BadRequestException(
        'Select a single label or a page of suggestions',
      );
    }
    return this.withAiSlot(this.activeAlbums, albumId, () =>
      this.evaluateMissingLabels(albumId, target, expected),
    );
  }

  // The global throttler exempts admin endpoints. Bound concurrent AI work per process.
  private async withAiSlot<T>(
    active: Set<string>,
    key: string,
    work: () => Promise<T>,
  ) {
    if (this.config.get<string>('ALBUM_AI_ENABLED') !== 'true') {
      throw new ServiceUnavailableException({ code: 'album_ai_disabled' });
    }
    if (active.has(key) || active.size >= MAX_ACTIVE_PREVIEWS) {
      throw new HttpException(
        { code: 'album_ai_busy' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    active.add(key);
    try {
      return await work();
    } finally {
      active.delete(key);
    }
  }

  async draftMeaning({ kind, name, tagId, categoryId }: DraftMeaning) {
    if (kind === 'tag' ? categoryId : tagId) {
      throw new BadRequestException('The ID must match the kind of label');
    }
    // Do not take a slot from a running scan. Drafts have their own limit.
    return this.withAiSlot(this.activeDrafts, kind + ':' + name, async () => {
      const settings = albumAiConfig(this.config);
      // The form may hold a new name for a saved label.
      const id = tagId ?? categoryId;
      const others = {
        where: { NOT: id ? { id } : { name } },
        select: { name: true },
      };
      const [covers, labels] = await Promise.all([
        this.labelCovers({ tagId, categoryId }),
        kind === 'tag'
          ? this.db.tag.findMany(others)
          : this.db.category.findMany(others),
      ]);
      const meaning = await draftMeaning(
        settings,
        { kind, name, otherLabels: labels.map((label) => label.name) },
        covers,
      );
      return { meaning, covers: covers.length };
    });
  }

  // Published albums show how the studio really uses a label.
  private async labelCovers({ tagId, categoryId }: SuggestionTarget) {
    if (!tagId && !categoryId) return [];
    const albums = await this.db.album.findMany({
      where: {
        ...publicAlbum,
        ...(tagId
          ? { tags: { some: { tagId } } }
          : { categories: { some: { categoryId } } }),
        coverImage: {
          is: {
            uploadStatus: 'completed',
            r2ObjectKey: { startsWith: 'albums/' },
          },
        },
      },
      select: {
        id: true,
        coverImage: {
          select: { albumId: true, uploadStatus: true, r2ObjectKey: true },
        },
      },
      // Random IDs mix old and new albums.
      orderBy: { id: 'asc' },
      take: MEANING_COVERS,
    });
    const covers = await Promise.allSettled(
      albums
        .filter(({ id, coverImage }) => isAlbumCover(id, coverImage))
        .map(({ coverImage }) => this.thumbnail(coverImage.r2ObjectKey)),
    );
    const loaded = covers.flatMap((cover) =>
      cover.status === 'fulfilled' ? [cover.value] : [],
    );
    // Otherwise the form would say that no album carries this label.
    if (covers.length && !loaded.length) {
      throw new ServiceUnavailableException({ code: 'album_ai_unavailable' });
    }
    return loaded;
  }

  private async evaluateMissingLabels(
    albumId: string,
    { tagId, categoryId, page }: PreviewSuggestions,
    expected?: ScanInput,
  ): Promise<AlbumPreview> {
    const album = await this.db.album.findUnique({
      where: { id: albumId, ...publicAlbum },
      select: {
        coverImage: {
          select: {
            id: true,
            albumId: true,
            uploadStatus: true,
            r2ObjectKey: true,
          },
        },
      },
    });
    if (!album) throw new NotFoundException('Published album not found');
    const cover = album.coverImage;
    if (
      !isAlbumCover(albumId, cover) ||
      (expected &&
        (expected.id !== cover.id ||
          expected.r2ObjectKey !== cover.r2ObjectKey)) ||
      !cover.r2ObjectKey?.startsWith('albums/')
    ) {
      throw new UnprocessableEntityException(
        'A completed album cover is required',
      );
    }

    const labelId = tagId ?? categoryId;
    const target = labelId && { id: labelId };
    const query = {
      select: selectLabel,
      orderBy: [{ createdAt: 'desc' as const }, { id: 'asc' as const }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE + 1,
    };
    const noLabels: Prisma.TagGetPayload<{ select: typeof selectLabel }>[] = [];
    const [tagRows, categoryRows] = await Promise.all([
      categoryId
        ? noLabels
        : this.db.tag.findMany({
            ...query,
            where: { ...target, ...missingTags(albumId) },
          }),
      tagId
        ? noLabels
        : this.db.category.findMany({
            ...query,
            // Exclude every existing link, including inherited parent categories.
            where: { ...target, albums: { none: { albumId } } },
          }),
    ]);
    const { labels: tags, meanings: tagMeanings } = splitGuidance(
      tagRows.slice(0, PAGE_SIZE),
    );
    const { labels: categories, meanings: categoryMeanings } = splitGuidance(
      categoryRows.slice(0, PAGE_SIZE),
    );
    const nextPage =
      tagRows.length > PAGE_SIZE || categoryRows.length > PAGE_SIZE
        ? page + 1
        : null;
    const questions: Question[] = [
      ...tags.map((t, i) => ({
        key: 't' + i,
        kind: 'tag' as const,
        name: t.name,
        ...(tagMeanings[i] && { meaning: tagMeanings[i] }),
      })),
      ...categories.map((c, i) => ({
        key: 'c' + i,
        kind: 'category' as const,
        name: c.name,
        ...(categoryMeanings[i] && { meaning: categoryMeanings[i] }),
      })),
    ];
    if (questions.length === 0) {
      return {
        albumId,
        provider: null,
        model: null,
        reason: 'no_candidates',
        reviewRequired: false,
        nextPage: null,
        tags: [],
        categories: [],
      };
    }
    if (
      expected &&
      (questions[0].name !== expected.label ||
        (questions[0].meaning ?? '') !== expected.meaning)
    ) {
      throw new ConflictException({ code: 'label_changed' });
    }
    const settings = albumAiConfig(this.config);
    const [image, extra] = await Promise.all([
      this.thumbnail(cover.r2ObjectKey),
      this.otherPhotos(albumId, cover.id),
    ]);
    const where = {
      ...currentCover(
        { tagId, categoryId },
        { albumId, coverImageId: cover.id, coverKey: cover.r2ObjectKey },
      ),
      // Never send or use a photo that was removed in the meantime.
      AND: extra.map(({ key }) => ({
        images: { some: { r2ObjectKey: key, uploadStatus: 'completed' } },
      })),
    };
    const validate = async () => {
      await this.assertCurrent(where, tags, categories);
      await expected?.checkLease();
    };
    const { provider, model, scores, fallbackReason } = await classifyAlbum(
      settings,
      [image, ...extra.map((photo) => photo.image)],
      questions,
      validate,
    );
    await validate();
    const matches = (labels: Label[], prefix: string) =>
      labels
        .map((label, i) => ({ ...label, score: scores[prefix + i] }))
        .filter((label) => label.score >= 0.8);
    return {
      albumId,
      provider,
      model,
      fallbackReason,
      reviewRequired: true,
      nextPage,
      tags: matches(tags, 't'),
      categories: matches(categories, 'c'),
    };
  }

  // A response is indexed by position. Check the exact labels we sent, even
  // for a paginated preview. Repeating the page query could shift positions.
  private async assertCurrent(
    where: Prisma.AlbumWhereUniqueInput & { id: string },
    tags: Label[],
    categories: Label[],
  ) {
    await this.db.$transaction(
      async (tx) => {
        const album = await tx.album.findUnique({
          where,
          select: { id: true },
        });
        if (!album) throw new UnprocessableEntityException('Album changed');
        const tagCount =
          tags.length &&
          (await tx.tag.count({
            where: { ...missingTags(where.id), OR: tags },
          }));
        const categoryCount =
          categories.length &&
          (await tx.category.count({
            where: { albums: { none: { albumId: where.id } }, OR: categories },
          }));
        if (tagCount !== tags.length || categoryCount !== categories.length) {
          throw new ConflictException({ code: 'label_changed' });
        }
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  // A cover often hides what the album is about, such as a birthday cake. Add
  // two photos spread over the album. The scan still works if they fail to load.
  private async otherPhotos(albumId: string, coverId: string) {
    const photos = await this.db.image.findMany({
      where: {
        albumId,
        id: { not: coverId },
        uploadStatus: 'completed',
        r2ObjectKey: { startsWith: 'albums/' },
      },
      select: { r2ObjectKey: true },
      orderBy: [{ orderIndex: 'asc' }, { id: 'asc' }],
    });
    const picked = new Set(
      [1, 2].map((part) => Math.floor((photos.length * part) / 3)),
    );
    const loaded: { key: string; image: string }[] = [];
    await Promise.all(
      photos
        .filter((_, i) => picked.has(i))
        .map(async ({ r2ObjectKey: key }, i) => {
          try {
            loaded[i] = { key, image: await this.thumbnail(key) };
          } catch {
            // The cover alone is still a valid question.
          }
        }),
    );
    // Drop the gap left by a photo that failed, but keep the album order.
    return loaded.filter(Boolean);
  }

  private async thumbnail(key: string) {
    try {
      const url = this.imageUrl.getSignedUrl(key, PHOTO_SIZE, PHOTO_SIZE);
      const response = await fetch(url, {
        redirect: 'error',
        signal: AbortSignal.timeout(5_000),
      });
      if (
        !response.ok ||
        response.headers.get('content-type')?.split(';')[0] !== 'image/webp'
      ) {
        await response.body?.cancel();
        throw new Error('Unexpected thumbnail');
      }
      const bytes = await readLimited(response, 1024 * 1024);
      const source = sharp(bytes, { limitInputPixels: PHOTO_SIZE ** 2 });
      const { format, width, height } = await source.metadata();
      if (format !== 'webp' || width > PHOTO_SIZE || height > PHOTO_SIZE) {
        throw new Error('Unexpected thumbnail format or dimensions');
      }
      // Apply EXIF orientation before dropping metadata and the signed URL.
      const image = await source.autoOrient().webp().toBuffer();
      return 'data:image/webp;base64,' + image.toString('base64');
    } catch {
      throw new ServiceUnavailableException({
        code: 'album_cover_unavailable',
      });
    }
  }
}
