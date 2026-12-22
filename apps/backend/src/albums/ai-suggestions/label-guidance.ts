import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

type Target = { tagId: string } | { categoryId: string };

export async function readMeaning(
  db: Pick<Prisma.TransactionClient, 'labelGuidance'>,
  target: Target,
) {
  const row = await db.labelGuidance.findUnique({
    where: target,
    select: { meaning: true },
  });
  return row?.meaning ?? '';
}

export async function saveMeaning(
  tx: Prisma.TransactionClient,
  target: Target,
  value: string,
) {
  const meaning = value.trim();
  if (!meaning) {
    await tx.labelGuidance.deleteMany({ where: target });
    return;
  }
  await tx.labelGuidance.upsert({
    where: target,
    create: { ...target, meaning },
    update: { meaning },
  });
}

export async function readExclusions(
  db: Pick<Prisma.TransactionClient, 'tagExclusion'>,
  tagId: string,
) {
  const rows = await db.tagExclusion.findMany({
    where: { tagId },
    select: { otherTagId: true },
    orderBy: { otherTagId: 'asc' },
  });
  return rows.map(({ otherTagId }) => otherTagId);
}

export async function saveExclusions(
  tx: Prisma.TransactionClient,
  tagId: string,
  otherTagIds: string[],
) {
  if (
    otherTagIds.includes(tagId) ||
    (await tx.tag.count({ where: { id: { in: otherTagIds } } })) !==
      otherTagIds.length
  ) {
    throw new BadRequestException('Thẻ không đi cùng không hợp lệ');
  }
  await tx.tagExclusion.deleteMany({
    where: { OR: [{ tagId }, { otherTagId: tagId }] },
  });
  await tx.tagExclusion.createMany({
    data: otherTagIds.flatMap((otherTagId) => [
      { tagId, otherTagId },
      { tagId: otherTagId, otherTagId: tagId },
    ]),
  });
}
