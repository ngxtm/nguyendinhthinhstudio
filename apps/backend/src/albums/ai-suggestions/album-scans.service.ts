import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { runSerializableWithRetry } from '../../prisma/serializable-retry';
import type { SuggestionTarget } from './suggestions.dto';
import { PrismaService } from '../../prisma/prisma.service';
import { scanSettings } from './album-scan.config';

export const SCAN_PAGE_SIZE = 20;
const active = ['queued', 'running'];
const questionSelect = {
  name: true,
  guidance: { select: { meaning: true } },
} as const;

@Injectable()
export class AlbumScansService {
  constructor(
    private readonly db: PrismaService,
    private readonly config: ConfigService,
  ) {}

  private requireEnabled() {
    if (!scanSettings(this.config).enabled) {
      throw new ServiceUnavailableException({ code: 'album_ai_disabled' });
    }
  }

  async start({ tagId, categoryId }: SuggestionTarget) {
    this.requireEnabled();
    if (Boolean(tagId) === Boolean(categoryId)) {
      throw new BadRequestException('Provide exactly one tagId or categoryId');
    }
    const target = tagId ? { tagId } : { categoryId };
    try {
      return await runSerializableWithRetry(() =>
        this.db.$transaction(
          async (tx) => {
            const label = tagId
              ? await tx.tag.findUnique({
                  where: { id: tagId },
                  select: questionSelect,
                })
              : await tx.category.findUnique({
                  where: { id: categoryId },
                  select: questionSelect,
                });
            if (!label) throw new NotFoundException('Label not found');
            const meaning = label.guidance?.meaning ?? '';
            const previous = await tx.albumScan.findUnique({
              where: target,
              select: {
                id: true,
                status: true,
                label: true,
                meaning: true,
                _count: { select: { suggestions: true } },
              },
            });
            if (previous) {
              // A new name or meaning lets this scan replace old suggestions. Otherwise never discard pending decisions.
              if (
                previous.label === label.name &&
                previous.meaning === meaning &&
                (previous.status !== 'completed' ||
                  previous._count.suggestions > 0)
              ) {
                throw new ConflictException({ code: 'scan_already_exists' });
              }
              await tx.albumScan.delete({ where: { id: previous.id } });
            }
            return tx.albumScan.create({
              data: { ...target, label: label.name, meaning },
              select: { id: true },
            });
          },
          { isolationLevel: 'Serializable' },
        ),
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        ['P2002', 'P2025', 'P2003'].includes(error.code)
      ) {
        throw new ConflictException({ code: 'scan_target_changed' });
      }
      throw error;
    }
  }

  async control(id: string, action: 'pause' | 'resume') {
    const resume = action === 'resume';
    if (resume) this.requireEnabled();
    // A new name or meaning changes the question asked of the model. Its saved
    // cursor is no longer valid. A slug change alone keeps the same question.
    const sameLabel = resume
      ? Prisma.sql`AND (
          EXISTS (SELECT 1 FROM "Tag" t WHERE t.id = s."tagId" AND t.name = s.label)
          OR EXISTS (SELECT 1 FROM "Category" c WHERE c.id = s."categoryId" AND c.name = s.label)
        ) AND s.meaning = COALESCE((
          SELECT g.meaning FROM "LabelGuidance" g
          WHERE g."tagId" = s."tagId" OR g."categoryId" = s."categoryId"
        ), '')`
      : Prisma.empty;
    const changed = await this.db.$executeRaw`
      UPDATE "AlbumScan" AS s
      SET "status" = ${resume ? 'queued' : 'paused'}, "leaseId" = NULL,
          "lastError" = NULL, "attempts" = 0, "retryKey" = NULL,
          "availableAt" = clock_timestamp(), "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" = ${id}
        AND "status" IN (${Prisma.join(resume ? ['paused', 'failed'] : active)})
        ${sameLabel}
    `;
    if (!changed) throw new ConflictException({ code: 'scan_state_changed' });
    return { id };
  }

  async list(page: number) {
    const [items, total, activeCount, pendingCount] =
      await this.db.$transaction(
        [
          this.db.albumScan.findMany({
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            skip: (page - 1) * SCAN_PAGE_SIZE,
            take: SCAN_PAGE_SIZE,
            select: {
              id: true,
              tagId: true,
              categoryId: true,
              label: true,
              meaning: true,
              status: true,
              total: true,
              processed: true,
              skipped: true,
              lastError: true,
              createdAt: true,
              tag: { select: questionSelect },
              category: { select: questionSelect },
              _count: { select: { suggestions: true } },
            },
          }),
          this.db.albumScan.count(),
          this.db.albumScan.count({ where: { status: { in: active } } }),
          this.db.albumSuggestion.count(),
        ],
        { isolationLevel: 'RepeatableRead' },
      );
    return {
      ...scanSettings(this.config),
      total,
      activeCount,
      pendingCount,
      page,
      pageSize: SCAN_PAGE_SIZE,
      items: items.map(
        ({ tag, category, _count, tagId, categoryId, meaning, ...scan }) => ({
          ...scan,
          kind: tagId ? 'tag' : 'category',
          labelId: tagId ?? categoryId,
          renamed: (tag ?? category)?.name !== scan.label,
          meaningChanged:
            ((tag ?? category)?.guidance?.meaning ?? '') !== meaning,
          pendingCount: _count.suggestions,
        }),
      ),
    };
  }
}
