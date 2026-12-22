import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { runSerializableWithRetry } from '../prisma/serializable-retry';
import {
  type LabelKind,
  labelUsageVersion,
  requireUsageVersion,
} from './label-usage-version';

type Target = { tagId: string | null; categoryId: string | null };

// Retry the whole write if a concurrent tree edit invalidates its reads.
export async function writeClassification<T>(
  db: PrismaService,
  write: (tx: Prisma.TransactionClient) => Promise<T>,
) {
  try {
    return await runSerializableWithRetry(() =>
      db.$transaction(write, { isolationLevel: 'Serializable' }),
    );
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2003'
    ) {
      throw new ConflictException({ code: 'album_classification_changed' });
    }
    throw error;
  }
}

// Lock labels before consuming suggestions. A concurrent deletion also cascades
// to scans and suggestions, so the opposite lock order can deadlock.
export async function lockReviewLabels(
  tx: Prisma.TransactionClient,
  targets: Target[],
) {
  const tags = targets.map((target) => target.tagId).filter(Boolean);
  const categories = targets.map((target) => target.categoryId).filter(Boolean);
  if (tags.length) {
    await tx.$queryRaw`SELECT id FROM "Tag" WHERE id IN (${Prisma.join(tags)}) ORDER BY id FOR SHARE`;
  }
  if (categories.length) {
    await tx.$queryRaw`SELECT id FROM "Category" WHERE id IN (${Prisma.join(categories)}) ORDER BY id FOR SHARE`;
  }
}

export function deleteUnusedLabel(
  db: PrismaService,
  kind: LabelKind,
  id: string,
  expected: string,
) {
  return runSerializableWithRetry(() =>
    db.$transaction(
      async (tx) => {
        // FOR UPDATE conflicts with the FK check on every new link. A separate
        // READ COMMITTED query then sees all links committed while we waited.
        const table =
          kind === 'tag' ? Prisma.sql`"Tag"` : Prisma.sql`"Category"`;
        const [label] = await tx.$queryRaw<{ name: string; slug: string }[]>`
          SELECT name, slug FROM ${table} WHERE id = ${id} FOR UPDATE
        `;
        if (!label) throw new NotFoundException(`Không tìm thấy ${kind}`);
        if (
          kind === 'category' &&
          (await tx.category.count({ where: { parentId: id } }))
        ) {
          throw new ConflictException({
            code: 'category_has_children',
            message:
              'Hãy chuyển hoặc xóa các danh mục con trước khi xóa danh mục này.',
          });
        }
        const count =
          kind === 'tag'
            ? await tx.albumTag.count({ where: { tagId: id } })
            : await tx.albumCategory.count({ where: { categoryId: id } });
        if (count) {
          throw new ConflictException({
            code: 'label_in_use',
            message: `Không thể xóa "${label.name}" vì đang được sử dụng trong ${count} bộ ảnh.`,
          });
        }
        requireUsageVersion(expected, labelUsageVersion(kind, id, label, []));
        if (kind === 'tag') await tx.tag.delete({ where: { id } });
        else await tx.category.delete({ where: { id } });
        return { message: `Xóa ${kind} thành công` };
      },
      { isolationLevel: 'ReadCommitted' },
    ),
  );
}
