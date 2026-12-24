import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { buildCategoryAssignments } from './category-assignments';
import type { UpdateAlbumDto } from './dto/update-album.dto';

type Classification = {
  classificationRevision: string | null;
  tags: { tagId: string; tag: { slug: string } }[];
  categories: { categoryId: string; source: string; depth: number }[];
};

// The database rotates the revision on every link change, even if the set
// becomes empty again. Keep the content hash for slug changes and journals
// created before the migration. Views and metadata edits never rotate it.
export function classificationVersion(album: Classification) {
  const tags = album.tags.map(({ tagId, tag }) => [tagId, tag.slug]).sort();
  const categories = album.categories
    .map(({ categoryId, source, depth }) => [categoryId, source, depth])
    .sort();
  const hash = createHash('sha256').update(JSON.stringify([tags, categories]));
  if (album.classificationRevision) hash.update(album.classificationRevision);
  return hash.digest('hex');
}

export async function classificationChanges(
  tx: Prisma.TransactionClient,
  id: string,
  { tagSlugs, categoryIds, classificationVersion: expected }: UpdateAlbumDto,
): Promise<Pick<Prisma.AlbumUpdateInput, 'tags' | 'categories'>> {
  if (tagSlugs === undefined && categoryIds === undefined) return {};
  if (tagSlugs === null || categoryIds === null) {
    throw new BadRequestException('Provide an array to replace album labels');
  }
  if (!expected) {
    throw new ConflictException({
      code: 'album_classification_changed',
      reason: 'version_required',
      message:
        'Vui lòng tải lại trang quản trị và chọn lại thẻ, danh mục trước khi lưu.',
    });
  }
  const current = await tx.album.findUnique({
    where: { id },
    select: {
      classificationRevision: true,
      tags: { select: { tagId: true, tag: { select: { slug: true } } } },
      categories: { select: { categoryId: true, source: true, depth: true } },
    },
  });
  if (!current) throw new NotFoundException('Album not found');
  if (expected !== classificationVersion(current)) {
    throw new ConflictException({
      code: 'album_classification_changed',
      reason: 'version_mismatch',
      message: 'Phân loại đã thay đổi. Tải lại thẻ và danh mục trước khi lưu.',
    });
  }
  const changes: Pick<Prisma.AlbumUpdateInput, 'tags' | 'categories'> = {};
  if (tagSlugs !== undefined) {
    const tags = await tx.tag.findMany({
      where: { slug: { in: tagSlugs } },
      select: { id: true, slug: true },
    });
    if (tags.length !== tagSlugs.length) {
      const found = new Set(tags.map(({ slug }) => slug));
      throw new BadRequestException(
        'Tags not found or duplicated: ' +
          tagSlugs.filter((slug) => !found.has(slug)).join(', '),
      );
    }
    changes.tags = {
      deleteMany: {},
      create: tags.map(({ id: tagId }) => ({ tagId })),
    };
  }
  if (categoryIds !== undefined) {
    // Keep unchanged links, so their creation time still tells which category
    // came first.
    const next = await buildCategoryAssignments(tx, categoryIds);
    const same = (
      a: (typeof next)[number],
      b: Classification['categories'][number],
    ) =>
      a.categoryId === b.categoryId &&
      a.source === b.source &&
      a.depth === b.depth;
    changes.categories = {
      deleteMany: {
        categoryId: {
          in: current.categories
            .filter((link) => !next.some((wanted) => same(wanted, link)))
            .map(({ categoryId }) => categoryId),
        },
      },
      create: next.filter(
        (wanted) => !current.categories.some((link) => same(wanted, link)),
      ),
    };
  }
  return changes;
}
