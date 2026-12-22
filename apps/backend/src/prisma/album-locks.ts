import type { Prisma } from '@prisma/client';

// When both are needed, always lock uploads before gallery changes. A move
// between two galleries locks their IDs in ascending order.
export function lockAlbumUploads(tx: Prisma.TransactionClient, id: string) {
  return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'image-upload-album:' + id}, 0))`;
}

export function lockAlbumGallery(tx: Prisma.TransactionClient, id: string) {
  return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'album-images:' + id}, 0))`;
}
