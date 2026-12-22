import { createHash, randomUUID } from 'node:crypto';
import {
  HttpException,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { type AlbumScan, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { lockReviewLabels } from '../album-label-locks';
import { scanSettings } from './album-scan.config';
import { countCandidates, eligibleAlbums } from './album-candidates';
import {
  AlbumSuggestionsService,
  currentCover,
} from './album-suggestions.service';

function activeLease(job: AlbumScan) {
  // All replicas use the same clock, even if their session time zones differ.
  return Prisma.sql`s."id" = ${job.id} AND s."leaseId" = ${job.leaseId}
    AND s."status" = 'running' AND s."availableAt" > clock_timestamp()`;
}

// Do not persist raw provider errors, signed URLs or request contents.
function failureCode(error: unknown) {
  if (!(error instanceof HttpException)) return 'scan_failed';
  if ([404, 422].includes(error.getStatus())) return 'album_changed';
  const details = error.getResponse() as {
    code?: string;
    primary?: string;
    backup?: string;
    contentRefused?: boolean;
  };
  if (details.code === 'label_changed') return 'label_changed';
  if (details.code === 'album_ai_busy') return 'busy';
  if (details.code === 'album_cover_unavailable') return 'cover';
  if (details.code !== 'album_ai_unavailable') return 'scan_failed';
  if (details.contentRefused) return 'content_refused';
  const reasons = [details.primary, details.backup];
  if (reasons.includes('configuration')) return 'configuration';
  if (reasons.includes('rejected')) return 'rejected';
  if (reasons.includes('quota')) return 'quota';
  return 'provider';
}

@Injectable()
export class AlbumScanWorker
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(AlbumScanWorker.name);
  private timer?: NodeJS.Timeout;
  private stopped = false;

  constructor(
    private readonly db: PrismaService,
    private readonly config: ConfigService,
    private readonly suggestions: AlbumSuggestionsService,
  ) {}

  onApplicationBootstrap() {
    if (scanSettings(this.config).enabled) this.schedule(100);
  }

  onModuleDestroy() {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  // One album at a time per process. While idle, avoid a tight database poll.
  private schedule(delay: number) {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      void this.runNext()
        .then((worked) => this.schedule(worked ? 1500 : 10000))
        .catch(() => {
          this.logger.warn('Album scan queue unavailable');
          this.schedule(30000);
        });
    }, delay);
    this.timer.unref();
  }

  async runNext(): Promise<boolean> {
    if (this.stopped || !scanSettings(this.config).enabled) return false;
    // The claim commits before any network work. Another replica can recover
    // after a crash. A late result must still own the lease to write anything.
    const [job] = await this.db.$queryRaw<AlbumScan[]>`
      UPDATE "AlbumScan"
      SET "leaseId" = ${randomUUID()}, "status" = 'running',
          "availableAt" = clock_timestamp() + INTERVAL '90 seconds', "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" = (
        SELECT "id" FROM "AlbumScan"
        WHERE "status" IN ('queued', 'running') AND "availableAt" <= CURRENT_TIMESTAMP
        ORDER BY "availableAt", "createdAt", "id"
        FOR UPDATE SKIP LOCKED LIMIT 1
      )
      RETURNING *
    `;
    if (!job) return false;
    try {
      await this.process(job);
    } catch {
      await this.finish(job, { status: 'failed', lastError: 'scan_failed' });
    }
    return true;
  }

  private async process(job: AlbumScan) {
    const rows = await this.db.$queryRaw<
      { id: string; coverImageId: string; r2ObjectKey: string }[]
    >`
      SELECT a."id", a."coverImageId", i."r2ObjectKey"
      ${eligibleAlbums(job, job.cursor, job.createdAt)}
      ORDER BY a."id" ASC LIMIT 2
    `;
    const album = rows[0];
    if (!album) {
      await this.finish(job, {
        status: 'completed',
        total: job.processed,
        attempts: 0,
        retryKey: null,
        lastError: null,
      });
      return;
    }
    const processed = job.processed + 1;
    const last = rows.length === 1;
    const total = last
      ? processed
      : (job.total ??
        (await countCandidates(this.db, job, job.createdAt))[0].total);
    const progress = {
      cursor: album.id,
      processed,
      total,
      attempts: 0,
      retryKey: null,
      lastError: null,
      status: last ? 'completed' : 'running',
    };
    const cover = { id: album.coverImageId, r2ObjectKey: album.r2ObjectKey };
    let result: Awaited<ReturnType<AlbumSuggestionsService['preview']>>;
    try {
      result = await this.suggestions.preview(
        album.id,
        {
          ...(job.tagId
            ? { tagId: job.tagId }
            : { categoryId: job.categoryId }),
          page: 1,
        },
        {
          ...cover,
          label: job.label,
          meaning: job.meaning,
          checkLease: () => this.checkLease(job),
        },
      );
    } catch (error) {
      const lastError = failureCode(error);
      // Eligibility and the image itself may change while a scan is waiting.
      const retryKey = createHash('sha256')
        .update(JSON.stringify([album.id, cover.id, cover.r2ObjectKey]))
        .digest('hex');
      const attempts = job.retryKey === retryKey ? job.attempts : 0;
      if (attempts < 2 && ['provider', 'busy', 'cover'].includes(lastError)) {
        await this.finish(
          job,
          {
            lastError,
            total,
            retryKey,
            attempts: attempts + 1,
          },
          undefined,
          attempts ? 60 : 10,
        );
      } else if (
        ['album_changed', 'cover', 'content_refused'].includes(lastError)
      ) {
        await this.finish(job, { ...progress, skipped: { increment: 1 } });
      } else {
        await this.finish(job, { status: 'failed', lastError, total });
      }
      return;
    }
    const match = (job.tagId ? result.tags : result.categories)[0];
    await this.finish(
      job,
      progress,
      match
        ? {
            slug: match.slug,
            data: {
              albumId: album.id,
              scanId: job.id,
              coverImageId: cover.id,
              coverKey: cover.r2ObjectKey,
              score: match.score,
              provider: result.provider,
            },
          }
        : undefined,
    );
  }

  private async checkLease(job: AlbumScan) {
    const [active] = await this.db.$queryRaw<{ id: string }[]>`
      SELECT s.id FROM "AlbumScan" s WHERE ${activeLease(job)}
    `;
    if (!active || this.stopped)
      throw new ServiceUnavailableException({ code: 'scan_stopped' });
  }

  private async finish(
    job: AlbumScan,
    changes: Prisma.AlbumScanUpdateInput,
    proposal?: { slug: string; data: Prisma.AlbumSuggestionCreateManyInput },
    delaySeconds = 0,
  ) {
    if (this.stopped) return;
    await this.db.$transaction(async (tx) => {
      // Keep the same label -> scan lock order as deletion. Never hold a
      // database lock while the provider is processing a thumbnail.
      if (proposal) await lockReviewLabels(tx, [job]);
      const [owned] = await tx.$queryRaw<
        { availableAt: Date; name: string; slug: string; meaning: string }[]
      >`
        SELECT clock_timestamp() + ${delaySeconds} * INTERVAL '1 second' AS "availableAt",
               COALESCE(t.name, c.name) AS name, COALESCE(t.slug, c.slug) AS slug,
               COALESCE(g."meaning", '') AS meaning
        FROM "AlbumScan" s
        LEFT JOIN "Tag" t ON t.id = s."tagId"
        LEFT JOIN "Category" c ON c.id = s."categoryId"
        LEFT JOIN "LabelGuidance" g ON g."tagId" = t.id OR g."categoryId" = c.id
        WHERE ${activeLease(job)} FOR UPDATE OF s
      `;
      if (!owned) return;
      const stale =
        proposal &&
        (owned.name !== job.label ||
          owned.meaning !== job.meaning ||
          owned.slug !== proposal.slug);
      const outcome = stale
        ? { status: 'failed', lastError: 'label_changed' }
        : changes;
      await tx.albumScan.update({
        where: { id: job.id },
        data: { availableAt: owned.availableAt, leaseId: null, ...outcome },
        select: { id: true },
      });
      if (!proposal || stale) return;
      const suggestion = proposal.data;
      // Serialize cover changes and FK inserts with the eligibility check.
      await tx.$queryRaw`SELECT id FROM "Album" WHERE id = ${suggestion.albumId} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "Image" WHERE id = ${suggestion.coverImageId} FOR SHARE`;
      const current = await tx.album.findUnique({
        where: currentCover(job, suggestion),
        select: { id: true },
      });
      if (!current) {
        await tx.albumScan.update({
          where: { id: job.id },
          data: { skipped: { increment: 1 } },
        });
        return;
      }
      await tx.albumSuggestion.create({ data: suggestion });
    });
  }
}
