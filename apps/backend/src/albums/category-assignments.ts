import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

type CategoryAssignment = {
  categoryId: string;
  depth: number;
  source: 'manual' | 'parent';
};

type CategoryReader = Pick<Prisma.TransactionClient, 'category'>;

async function readParents(db: CategoryReader) {
  const rows = await db.category.findMany({
    select: { id: true, parentId: true },
  });
  return new Map(rows.map(({ id, parentId }) => [id, parentId]));
}

// A manual assignment has depth 0 and always wins. Multiple paths to an
// ancestor collapse to the shortest path, including after a subtree moves.
function assignmentsFor(parents: Map<string, string | null>, direct: string[]) {
  const depths = new Map<string, number>();
  for (const id of direct) {
    const path = new Set<string>();
    let cursor = id;
    while (cursor !== null) {
      if (!parents.has(cursor))
        throw new BadRequestException('Category not found: ' + cursor);
      if (path.has(cursor))
        throw new BadRequestException('Danh mục không thể tạo thành vòng lặp');
      const depth = path.size;
      if ((depths.get(cursor) ?? Infinity) <= depth) break;
      depths.set(cursor, depth);
      path.add(cursor);
      cursor = parents.get(cursor);
    }
  }
  return Array.from(
    depths,
    ([categoryId, depth]): CategoryAssignment => ({
      categoryId,
      depth,
      source: depth === 0 ? 'manual' : 'parent',
    }),
  ).sort(
    (a, b) => a.depth - b.depth || a.categoryId.localeCompare(b.categoryId),
  );
}

export async function buildCategoryAssignments(
  db: CategoryReader,
  categoryIds: string[] = [],
) {
  if (!categoryIds?.length) return [];
  return assignmentsFor(await readParents(db), categoryIds);
}

export async function validateParent(
  db: CategoryReader,
  id: string,
  parentId: string | null,
) {
  if (parentId === null) return;
  const parents = await readParents(db);
  parents.set(id, parentId);
  assignmentsFor(parents, [id]);
}

// Recompute only derived links. Keep direct choices and their creation times
// intact. Load the tree once for the entire operation, not once per album.
export async function rebuildInheritedCategories(
  tx: Prisma.TransactionClient,
  albumIds: string[],
) {
  if (!albumIds.length) return;
  const parents = await readParents(tx);
  const manual = await tx.albumCategory.findMany({
    where: { albumId: { in: albumIds }, source: 'manual' },
    select: { albumId: true, categoryId: true },
  });
  const directByAlbum = new Map<string, string[]>();
  for (const { albumId, categoryId } of manual) {
    const ids = directByAlbum.get(albumId) ?? [];
    ids.push(categoryId);
    directByAlbum.set(albumId, ids);
  }
  const inherited = Array.from(directByAlbum).flatMap(([albumId, direct]) =>
    assignmentsFor(parents, direct)
      .filter((link) => link.source === 'parent')
      .map((link) => ({ ...link, albumId })),
  );
  await tx.albumCategory.deleteMany({
    where: { albumId: { in: albumIds }, source: 'parent' },
  });
  if (inherited.length) await tx.albumCategory.createMany({ data: inherited });
}
