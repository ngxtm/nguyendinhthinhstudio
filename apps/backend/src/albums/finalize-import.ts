import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { classificationVersion } from './album-classification';
import { activeUpload, lockAlbumForPublication } from './album-publication';
import type { FinalizeImportDto } from './dto/finalize-import.dto';

const importSnapshot = {
  tags: { select: { tagId: true, tag: { select: { slug: true } } } },
  categories: { select: { categoryId: true, source: true, depth: true } },
  images: {
    select: {
      id: true,
      uploadStatus: true,
      altText: true,
      importAltApplied: true,
    },
  },
} satisfies Prisma.AlbumInclude;

type ImportSnapshot = Prisma.AlbumGetPayload<{
  include: typeof importSnapshot;
}>;

function sameSet(actual: string[], expected: string[]) {
  const remaining = new Set(expected);
  return (
    actual.length === expected.length &&
    actual.every((id) => remaining.delete(id))
  );
}

function verifyApproval(album: ImportSnapshot, approved: FinalizeImportDto) {
  const published = album.status === 'published';
  if (
    album.deleteStatus !== 'active' ||
    (!published && album.status !== 'draft') ||
    (!published && approved.expectedStatus === 'published')
  ) {
    throw new ConflictException({ code: 'album_import_inactive' });
  }
  const direct = album.categories.filter((link) => link.source === 'manual');
  if (
    classificationVersion(album) !== approved.classificationVersion ||
    !sameSet(
      album.tags.map(({ tag }) => tag.slug),
      approved.tagSlugs,
    ) ||
    !sameSet(
      direct.map(({ categoryId }) => categoryId),
      approved.categoryIds,
    )
  ) {
    throw new ConflictException({ code: 'album_classification_changed' });
  }
  // The importer already saved the approved metadata when it created the draft.
  // Replacing it here would silently overwrite an editor's later changes.
  if (
    album.title !== approved.title ||
    album.slug !== approved.slug ||
    album.shootDate?.toISOString().slice(0, 10) !== approved.shootDate ||
    album.metaTitle !== (approved.metaTitle?.trim() || null) ||
    album.metaDescription !== (approved.metaDescription?.trim() || null) ||
    album.description ||
    ((published || album.coverImageId !== null) &&
      album.coverImageId !== approved.coverImageId)
  ) {
    throw new ConflictException({ code: 'album_import_content_changed' });
  }
  const alts = new Map(approved.images.map((image) => [image.id, image]));
  if (!alts.has(approved.coverImageId)) {
    throw new BadRequestException({ code: 'album_cover_unresolved' });
  }
  if (
    album.images.length !== alts.size ||
    album.images.some(
      (image) => image.uploadStatus !== 'completed' || !alts.has(image.id),
    )
  ) {
    throw new ConflictException({ code: 'album_image_membership_mismatch' });
  }
  const changes: FinalizeImportDto['images'] = [];
  for (const { id, altText, importAltApplied } of album.images) {
    const target = alts.get(id);
    if (altText === target.altText) continue;
    // A previous commit may have lost its HTTP response. Once the importer
    // filled this image, even the exact same blank is a later editor choice.
    if (importAltApplied) {
      throw new ConflictException({ code: 'album_import_content_changed' });
    }
    // Recovery lists each blank explicitly. A different null caption may
    // be an editor's change since the importer inspected the draft.
    const newUpload =
      !published &&
      approved.expectedStatus === undefined &&
      altText === null &&
      target.expectedBlankAlt === undefined;
    const repair =
      approved.expectedStatus === album.status &&
      !altText?.trim() &&
      altText === target.expectedBlankAlt;
    if (!newUpload && !repair) {
      throw new ConflictException({ code: 'album_import_content_changed' });
    }
    changes.push(target);
  }
  return changes;
}

const receipt = {
  id: true,
  status: true,
  publishedAt: true,
  coverImageId: true,
} as const;

export async function finalizeImport(
  tx: Prisma.TransactionClient,
  id: string,
  approved: FinalizeImportDto,
) {
  // Use the same lock order as upload admission and gallery mutations. At READ
  // COMMITTED the snapshot below includes changes committed while we waited.
  await lockAlbumForPublication(tx, id);
  await tx.$queryRaw`SELECT id FROM "Image" WHERE "albumId" = ${id} ORDER BY id FOR UPDATE`;
  await tx.$queryRaw`SELECT t.id FROM "AlbumTag" l JOIN "Tag" t ON t.id = l."tagId"
    WHERE l."albumId" = ${id} ORDER BY t.id FOR SHARE`;
  await tx.$queryRaw`SELECT "categoryId" FROM "AlbumCategory" WHERE "albumId" = ${id}
    ORDER BY "categoryId" FOR SHARE`;

  const album = await tx.album.findUnique({
    where: { id },
    include: { ...importSnapshot, imageUploads: activeUpload() },
  });
  if (!album) throw new NotFoundException('Album not found');
  const changes = verifyApproval(album, approved);
  if (
    album.imageUploads.length &&
    (album.status !== 'published' || changes.length)
  ) {
    throw new ConflictException({ code: 'album_upload_in_progress' });
  }
  if (changes.length) await saveAltText(tx, id, changes);
  if (album.status === 'published') {
    return {
      id,
      status: album.status,
      publishedAt: album.publishedAt,
      coverImageId: album.coverImageId,
    };
  }

  return tx.album.update({
    where: { id, status: 'draft', deleteStatus: 'active' },
    data: {
      coverImageId: approved.coverImageId,
      status: 'published',
      publishedAt: new Date(),
      imageCount: approved.images.length,
    },
    select: receipt,
  });
}

async function saveAltText(
  tx: Prisma.TransactionClient,
  id: string,
  changes: FinalizeImportDto['images'],
) {
  const updates = Prisma.join(
    changes.map(
      ({ id: imageId, altText }) => Prisma.sql`(${imageId}, ${altText})`,
    ),
  );
  const changed = await tx.$executeRaw`
    UPDATE "Image" AS image SET "altText" = approved.alt, "importAltApplied" = true
    FROM (VALUES ${updates}) AS approved(id, alt)
    WHERE image.id = approved.id AND image."albumId" = ${id} AND image."uploadStatus" = 'completed'
  `;
  if (changed !== changes.length) {
    throw new ConflictException({ code: 'album_image_membership_mismatch' });
  }
}
