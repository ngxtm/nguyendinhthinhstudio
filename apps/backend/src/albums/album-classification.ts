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

async function verifiedTagAdditions(
  tx: Prisma.TransactionClient,
  additions: NonNullable<UpdateAlbumDto['addTags']>,
  current: Classification,
) {
  // A tag may have changed slug while the importer was processing another
  // album. Hold its identity stable until this transaction commits.
  const rows = await tx.$queryRaw<{ id: string; slug: string }[]>`
    SELECT id, slug FROM "Tag"
    WHERE id IN (${Prisma.join(additions.map(({ id }) => id))})
    ORDER BY id FOR SHARE
  `;
  const slugs = new Map(rows.map(({ id, slug }) => [id, slug]));
  if (additions.some(({ id, slug }) => slugs.get(id) !== slug)) {
    throw new ConflictException({
      code: 'album_classification_changed',
      reason: 'tag_identity_changed',
    });
  }
  const existing = new Set(current.tags.map(({ tagId }) => tagId));
  return additions
    .filter(({ id }) => !existing.has(id))
    .map(({ id }) => ({ tagId: id }));
}

export async function classificationChanges(
  tx: Prisma.TransactionClient,
  id: string,
  {
    tagSlugs,
    addTags,
    categoryIds,
    classificationVersion: expected,
  }: UpdateAlbumDto,
): Promise<Pick<Prisma.AlbumUpdateInput, 'tags' | 'categories'>> {
  if (tagSlugs === undefined && !addTags && categoryIds === undefined)
    return {};
  if (addTags && tagSlugs !== undefined) {
    throw new BadRequestException('Cannot add and replace tags together');
  }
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
  if (addTags) {
    changes.tags = { create: await verifiedTagAdditions(tx, addTags, current) };
  }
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
