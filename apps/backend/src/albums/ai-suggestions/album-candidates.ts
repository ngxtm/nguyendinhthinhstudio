import { Prisma } from '@prisma/client';
import type { SuggestionTarget } from './suggestions.dto';

// Album.coverImageId is a foreign key, but it does not enforce that the image
// belongs to the album. Apply ownership before counting or paginating.
export function eligibleAlbums(
  { tagId, categoryId }: SuggestionTarget,
  cursor?: string,
  cutoff?: Date,
) {
  const linked = tagId
    ? Prisma.sql`SELECT 1 FROM "AlbumTag" WHERE "albumId" = a."id" AND ("tagId" = ${tagId}
        OR "tagId" IN (SELECT "otherTagId" FROM "TagExclusion" WHERE "tagId" = ${tagId}))`
    : Prisma.sql`SELECT 1 FROM "AlbumCategory" WHERE "albumId" = a."id" AND "categoryId" = ${categoryId}`;
  // Album.createdAt is stored as UTC without a time zone, unlike AlbumScan.createdAt.
  return Prisma.sql`
    FROM "Album" a
    JOIN "Image" i ON i."id" = a."coverImageId" AND i."albumId" = a."id"
    WHERE a."status" = 'published' AND a."deleteStatus" = 'active'
      AND i."uploadStatus" = 'completed' AND i."r2ObjectKey" LIKE 'albums/%'
      AND NOT EXISTS (${linked})
      ${cursor ? Prisma.sql`AND a."id" > ${cursor}` : Prisma.empty}
      ${cutoff ? Prisma.sql`AND a."createdAt" <= (${cutoff}::timestamptz AT TIME ZONE 'UTC')` : Prisma.empty}
  `;
}

export function countCandidates(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  target: SuggestionTarget,
  cutoff?: Date,
) {
  return db.$queryRaw<{ total: number }[]>`
    SELECT COUNT(*)::int AS total ${eligibleAlbums(target, undefined, cutoff)}
  `;
}
