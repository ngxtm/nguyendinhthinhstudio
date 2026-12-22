import { NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { lockReviewLabels, writeClassification } from './album-label-locks';
import { rebuildInheritedCategories } from './category-assignments';
import {
  type LabelKind,
  labelUsageVersion,
  requireUsageVersion,
} from './label-usage-version';

type UsageLabel = {
  name: string;
  slug: string;
  _count?: { albums: number; children: number };
};
const previewLimit = 100;
const directCategory = (categoryId: string) => ({
  categoryId,
  source: 'manual',
});
const labelFields = { name: true, slug: true } as const;
const linkFields = { albumId: true, assignmentId: true } as const;

async function loadLabel(
  tx: Prisma.TransactionClient,
  kind: LabelKind,
  id: string,
): Promise<UsageLabel | null> {
  if (kind === 'tag') {
    return tx.tag.findUnique({ where: { id }, select: labelFields });
  }
  return tx.category.findUnique({
    where: { id },
    select: {
      ...labelFields,
      _count: { select: { albums: true, children: true } },
    },
  });
}

async function directUsage(
  tx: Prisma.TransactionClient,
  kind: LabelKind,
  id: string,
) {
  const label = await loadLabel(tx, kind, id);
  if (!label) throw new NotFoundException('Không tìm thấy thẻ hoặc danh mục');

  const links =
    kind === 'tag'
      ? await tx.albumTag.findMany({
          where: { tagId: id },
          select: linkFields,
          orderBy: { albumId: 'asc' },
        })
      : await tx.albumCategory.findMany({
          where: directCategory(id),
          select: linkFields,
          orderBy: [{ createdAt: 'desc' }, { albumId: 'asc' }],
        });
  const albumIds = links.map(({ albumId }) => albumId);
  const usageVersion = labelUsageVersion(kind, id, label, links);
  return { label, count: label._count, albumIds, usageVersion };
}

export function previewLabelUsage(
  db: PrismaService,
  kind: LabelKind,
  id: string,
) {
  return db.$transaction(
    async (tx) => {
      const { label, count, albumIds, usageVersion } = await directUsage(
        tx,
        kind,
        id,
      );
      const albums = await tx.album.findMany({
        where: { id: { in: albumIds.slice(0, previewLimit) } },
        select: { id: true, title: true, slug: true },
        orderBy: [{ title: 'asc' }, { id: 'asc' }],
      });
      const albumCount = albumIds.length;
      const inheritedCount = count ? count.albums - albumCount : 0;
      const childrenCount = count?.children ?? 0;
      return {
        labelName: label.name,
        isUsed: albumCount + inheritedCount + childrenCount > 0,
        albumCount,
        ...(count && { inheritedCount, childrenCount }),
        albums,
        usageVersion,
      };
    },
    { isolationLevel: 'RepeatableRead' },
  );
}

export function removeDirectAssignments(
  db: PrismaService,
  kind: LabelKind,
  id: string,
  expected: string,
) {
  // Every serializable retry must compare with the same user confirmation.
  return writeClassification(db, async (tx) => {
    // Serialize a rename with confirmation and deletion of the links.
    await lockReviewLabels(tx, [
      {
        tagId: kind === 'tag' ? id : null,
        categoryId: kind === 'category' ? id : null,
      },
    ]);
    const { albumIds, usageVersion } = await directUsage(tx, kind, id);
    requireUsageVersion(expected, usageVersion);
    if (!albumIds.length) return 0;
    if (kind === 'tag') {
      return (await tx.albumTag.deleteMany({ where: { tagId: id } })).count;
    }
    const result = await tx.albumCategory.deleteMany({
      where: directCategory(id),
    });
    await rebuildInheritedCategories(tx, albumIds);
    return result.count;
  });
}
