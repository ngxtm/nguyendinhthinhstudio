import type { PrismaClient } from '@prisma/client';
import { publicAlbum } from '../albums/public-album';

export const contactChannels = ['zalo', 'phone', 'facebook', 'tiktok'] as const;
export type ContactChannel = (typeof contactChannels)[number];

export function vietnamDay(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
  }).format(now);
}

// One statement, so simultaneous requests cannot lose a count. A slug that is
// not public takes the same path and is counted without an album.
export async function addDailyStat(
  db: Pick<PrismaClient, '$executeRaw'>,
  action: ContactChannel | 'view',
  albumSlug?: string,
): Promise<void> {
  await db.$executeRaw`
    INSERT INTO "DailyStat" (day, action, "albumId", count)
    VALUES (
      ${vietnamDay()}::date,
      ${action},
      (SELECT id FROM "Album"
       WHERE slug = ${albumSlug ?? null}
         AND status = ${publicAlbum.status}
         AND "deleteStatus" = ${publicAlbum.deleteStatus}),
      1
    )
    ON CONFLICT (day, action, "albumId")
    DO UPDATE SET count = "DailyStat".count + 1`;
}
