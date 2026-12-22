import { ConflictException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { ImageUrlService } from '../../images/image-url.service';
import { PrismaService } from '../../prisma/prisma.service';
import { SCAN_PAGE_SIZE } from './album-scans.service';
import type { ReviewDecision, ReviewPage } from './suggestions.dto';
import { runSerializableWithRetry } from '../../prisma/serializable-retry';
import { RecommendationService } from '../recommendation.service';
import { rebuildInheritedCategories } from '../category-assignments';
import { lockReviewLabels } from '../album-label-locks';

const reviewSelect = {
  id: true,
  scanId: true,
  score: true,
  provider: true,
  coverKey: true,
  coverImageId: true,
  scan: {
    select: {
      label: true,
      tagId: true,
      categoryId: true,
      tag: {
        select: { name: true, exclusions: { select: { otherTagId: true } } },
      },
      category: { select: { name: true } },
    },
  },
  album: {
    select: {
      id: true,
      title: true,
      slug: true,
      status: true,
      deleteStatus: true,
      coverImage: {
        select: {
          id: true,
          albumId: true,
          uploadStatus: true,
          r2ObjectKey: true,
        },
      },
      tags: { select: { tagId: true } },
      categories: { select: { categoryId: true, source: true } },
    },
  },
} satisfies Prisma.AlbumSuggestionSelect;

type Review = Prisma.AlbumSuggestionGetPayload<{ select: typeof reviewSelect }>;

function auditTarget({ id, scanId, album, scan }: Review) {
  return {
    suggestionId: id,
    scanId,
    albumId: album.id,
    ...(scan.tagId ? { tagId: scan.tagId } : { categoryId: scan.categoryId }),
  };
}

function excludes(scan: Review['scan'], tagId: string) {
  return scan.tag?.exclusions.some(({ otherTagId }) => otherTagId === tagId);
}

function isCurrent({ album, scan, coverImageId, coverKey }: Review) {
  const cover = album.coverImage;
  return (
    album.status === 'published' &&
    album.deleteStatus === 'active' &&
    cover?.id === coverImageId &&
    cover.albumId === album.id &&
    cover.uploadStatus === 'completed' &&
    cover.r2ObjectKey === coverKey &&
    coverKey.startsWith('albums/') &&
    (scan.tag ?? scan.category)?.name === scan.label &&
    (scan.tagId
      ? !album.tags.some(
          ({ tagId }) => tagId === scan.tagId || excludes(scan, tagId),
        )
      : !album.categories.some(
          ({ categoryId, source }) =>
            categoryId === scan.categoryId && source !== 'parent',
        ))
  );
}

async function addCategories(
  tx: Prisma.TransactionClient,
  albumId: string,
  categoryIds: string[],
) {
  // A child may have been approved while its parent was awaiting review.
  // Replace the inherited link so the approval gets its own assignment ID.
  await tx.albumCategory.deleteMany({
    where: { albumId, categoryId: { in: categoryIds }, source: 'parent' },
  });
  await tx.albumCategory.createMany({
    data: categoryIds.map((categoryId) => ({
      albumId,
      categoryId,
      source: 'manual',
      depth: 0,
    })),
    skipDuplicates: true,
  });
  await rebuildInheritedCategories(tx, [albumId]);
}

@Injectable()
export class AlbumReviewsService {
  constructor(
    private readonly db: PrismaService,
    private readonly imageUrl: ImageUrlService,
    private readonly recommendations: RecommendationService,
  ) {}

  async decide({ ids, action }: ReviewDecision) {
    const where = { id: { in: ids } };
    const targets = await runSerializableWithRetry(() =>
      this.db.$transaction(
        async (tx) => {
          const pending = await tx.albumSuggestion.findMany({
            where,
            select: reviewSelect,
            orderBy: [{ albumId: 'asc' }, { id: 'asc' }],
          });
          if (action === 'approve') {
            await lockReviewLabels(
              tx,
              pending.map(({ scan }) => scan),
            );
          }
          const consumed = await tx.albumSuggestion.deleteMany({ where });
          if (consumed.count !== pending.length)
            throw new ConflictException({ code: 'review_changed' });
          if (action === 'dismiss') return pending.map(auditTarget);
          const valid = pending.filter(isCurrent);
          // Selecting a whole page can include both tags of an excluded pair.
          const clash = valid.find((row) =>
            valid.some(
              (other) =>
                other.album.id === row.album.id &&
                excludes(row.scan, other.scan.tagId),
            ),
          );
          if (clash) {
            throw new ConflictException({
              code: 'excluded_tags_selected',
              message: `Bộ ảnh "${clash.album.title}" đang được chọn cho hai thẻ không đi cùng nhau. Hãy bỏ chọn một thẻ.`,
            });
          }
          // Serialize changes to the same album in a stable order. Never replace a
          // list of tags submitted by another editor with the UI's earlier snapshot.
          for (const albumId of new Set(valid.map((row) => row.album.id))) {
            await tx.album.update({
              where: { id: albumId },
              data: { updatedAt: new Date() },
              select: { id: true },
            });
            const categoryIds = valid
              .filter((row) => row.album.id === albumId && row.scan.categoryId)
              .map((row) => row.scan.categoryId);
            if (categoryIds.length)
              await addCategories(tx, albumId, categoryIds);
          }
          const tags = valid.filter((row) => row.scan.tagId);
          if (tags.length) {
            await tx.albumTag.createMany({
              data: tags.map(({ album, scan }) => ({
                albumId: album.id,
                tagId: scan.tagId,
              })),
            });
          }
          return valid.map(auditTarget);
        },
        { isolationLevel: 'Serializable' },
      ),
    );
    const approved = action === 'approve' ? targets.length : 0;
    const dismissed = action === 'dismiss' ? targets.length : 0;
    if (approved) this.recommendations.clearCache();
    return {
      counts: { approved, dismissed, skipped: ids.length - targets.length },
      targets,
    };
  }

  async list({ page, scanId }: ReviewPage) {
    const where = { scanId };
    const [items, total] = await this.db.$transaction(
      [
        this.db.albumSuggestion.findMany({
          where,
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          skip: (page - 1) * SCAN_PAGE_SIZE,
          take: SCAN_PAGE_SIZE,
          select: reviewSelect,
        }),
        this.db.albumSuggestion.count({ where }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    return {
      page,
      total,
      pageSize: SCAN_PAGE_SIZE,
      items: items.map((item) => {
        const { id, scan, scanId, score, provider, album } = item;
        const stale = !isCurrent(item);
        return {
          id,
          scanId,
          score,
          provider,
          stale,
          label: scan.label,
          kind: scan.tagId ? 'tag' : 'category',
          album: {
            id: album.id,
            slug: album.slug,
            title: album.title,
            thumbnailUrl: stale
              ? null
              : this.imageUrl.getSignedUrl(item.coverKey, 400, 400),
          },
        };
      }),
    };
  }
}
