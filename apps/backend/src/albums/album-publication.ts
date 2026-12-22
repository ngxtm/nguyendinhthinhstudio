import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { lockAlbumGallery, lockAlbumUploads } from '../prisma/album-locks';
import { isAlbumCover } from './public-album';

// Upload admission and gallery moves use separate locks. Take both before
// checking the publication snapshot so neither can change it mid-operation.
export async function lockAlbumForPublication(
  tx: Prisma.TransactionClient,
  id: string,
) {
  await lockAlbumUploads(tx, id);
  await lockAlbumGallery(tx, id);
  await tx.$executeRaw`SELECT id FROM "Album" WHERE id = ${id} FOR UPDATE`;
}

export function activeUpload() {
  return {
    where: {
      OR: [
        { status: 'pending', expiresAt: { gt: new Date() } },
        { status: 'finalizing' },
      ],
    },
    select: { id: true },
    take: 1,
  } satisfies Prisma.ImageUploadFindManyArgs;
}

export async function preparePublication(
  tx: Prisma.TransactionClient,
  id: string,
  status: string | undefined,
) {
  if (status !== 'published' && status !== 'scheduled') return undefined;
  await lockAlbumForPublication(tx, id);
  const current = await tx.album.findUnique({
    where: { id },
    select: {
      status: true,
      deleteStatus: true,
      imageUploads: activeUpload(),
      coverImage: { select: { albumId: true, uploadStatus: true } },
    },
  });
  if (!current) throw new NotFoundException('Album not found');
  if (current.deleteStatus !== 'active') {
    throw new ConflictException({ code: 'album_inactive' });
  }
  if (status === 'published' && !isAlbumCover(id, current.coverImage)) {
    throw new BadRequestException({
      statusCode: 400,
      code: 'album_not_publishable',
      message:
        'Album must have a completed image and a cover before publishing',
    });
  }
  if (status === current.status) return undefined;
  if (current.imageUploads.length) {
    throw new ConflictException({
      code: 'album_upload_in_progress',
      message: 'Vui lòng đợi tải ảnh xong rồi xuất bản hoặc hẹn giờ.',
    });
  }
  return status === 'published' ? new Date() : undefined;
}
