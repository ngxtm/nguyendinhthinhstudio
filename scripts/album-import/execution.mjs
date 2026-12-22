import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    ApiRequestError,
    ProductionAlbumApi,
    ProductionApiClient,
    applyApprovedTagBackfill,
    executeApprovedAlbum,
    inspectApprovedAlbum,
    importJournalError,
} from './api.mjs';
import { stageWebp } from './images.mjs';
import { openExecutionJournal } from './execution-journal.mjs';
import { splitSharedUploads } from './upload-identity.mjs';

function byCaptureDate(left, right) {
    return (
        left.shootDate.localeCompare(right.shootDate) ||
        (left.partNumber ?? 1) - (right.partNumber ?? 1)
    );
}

async function prepareAlbum(source, state, { categoryIds, directory, api, pending }) {
    const album = structuredClone(source);
    album.categoryIds = (album.categorySlugs ?? []).map((slug) => {
        if (!categoryIds.has(slug)) throw new Error('unknown_album_category');
        return categoryIds.get(slug);
    });
    album.tagSlugs ??= [];
    const wasPublished = state.outcome === 'published' || state.wasPublished;
    if (!wasPublished) {
        await splitSharedUploads(api, album, state, pending);
        for (const image of album.images) {
            if (state.images[image.id]?.remoteImageId) continue;
            Object.assign(image, await stageWebp(image, directory));
        }
    }
    return album;
}

async function executeBatch(manifest, { api, client, directory, checkpoint, stdout, stderr }) {
    const { journalPath, journal, save, blanks } = checkpoint;
    const categories = await client.request('/categories');
    const categoryIds = new Map(categories.map((category) => [category.slug, category.id]));
    const jobs = [];
    let failed = 0;

    async function recordFailure(slug, state, error) {
        failed += 1;
        if (state.outcome === 'published') state.wasPublished = true;
        state.outcome = 'failed';
        state.lastError = importJournalError(error);
        await save();
        stderr?.(`failed ${slug}: ${state.lastError}\n`);
    }

    // Finish the whole read-only pass before the first production mutation.
    for (const album of [...manifest.albums].sort(byCaptureDate)) {
        // Reconciliation can split a duplicate legacy checkpoint. Keep its
        // proposed state private until the entire input batch is accepted.
        const original = journal.albums[album.slug] ?? { images: {} };
        const state = structuredClone(original);
        try {
            const pending = state.altRecoveryComplete ? undefined : blanks.get(album.slug);
            const prepared = await prepareAlbum(album, state, {
                categoryIds,
                directory,
                api,
                pending,
            });
            const inspection = await inspectApprovedAlbum(api, prepared, state, pending);
            if (inspection.published) state.wasPublished = true;
            if (state.remoteAlbumId) state.classificationVersion ??= inspection.version;
            jobs.push({ album: prepared, state, inspection, pending });
        } catch (error) {
            if (blanks.size) throw new Error(importJournalError(error));
            journal.albums[album.slug] = original;
            await recordFailure(album.slug, original, error);
            return { exitCode: 1, failed, journalPath };
        }
    }
    for (const { album, state } of jobs) journal.albums[album.slug] = state;
    const entries = journal.tagBackfill ? [] : (manifest.tagBackfill ?? []);
    const requiredTagSlugs = jobs
        .filter(({ state }) => !state.remoteAlbumId)
        .flatMap(({ album }) => album.tagSlugs);
    if (entries.length || requiredTagSlugs.length) {
        const result = await applyApprovedTagBackfill({
            api,
            entries,
            requiredTagSlugs,
            previous: journal.backfillProgress,
            onProgress: async (progress) => {
                if (!entries.length) return;
                journal.backfillProgress = progress;
                await save();
            },
        });
        if (entries.length) {
            journal.tagBackfill = result;
            delete journal.backfillProgress;
            await save();
        }
    }

    // The backfill saves before its first write. Otherwise pin any recovered
    // version or upload ID before the first album can be mutated.
    if (!entries.length) await save();
    for (const job of jobs) {
        const { album, state, pending } = job;
        try {
            // Earlier uploads can take minutes. Check for edits before sending
            // another image, or reporting an old publication as verified.
            const inspection =
                jobs.length > 1 || entries.length
                    ? await inspectApprovedAlbum(api, album, state, pending)
                    : job.inspection;
            await executeApprovedAlbum({
                api,
                album,
                journalAlbum: state,
                inspection,
                onProgress: save,
            });
            if (blanks.has(album.slug)) state.altRecoveryComplete = true;
            await save();
            if (inspection.published && inspection.repairs?.size) {
                stdout?.(`repaired missing alt text for ${album.slug}\n`);
            } else {
                stdout?.(
                    inspection.published
                        ? `skipped ${album.slug} (already published)\n`
                        : `published ${album.slug}\n`,
                );
            }
        } catch (error) {
            await recordFailure(album.slug, state, error);
            if (error instanceof ApiRequestError && error.status === 401) {
                stderr?.('authentication failed; execution stopped before the next album\n');
                break;
            }
        }
    }
    return { exitCode: failed ? 1 : 0, failed, journalPath };
}

export async function executeManifest(
    manifest,
    { env, fetchImpl, stdout, stderr, previousManifest },
) {
    const checkpoint = await openExecutionJournal(manifest, previousManifest);
    const client = new ProductionApiClient({ token: env.NDT_ADMIN_ACCESS_TOKEN, fetchImpl });
    const api = new ProductionAlbumApi(client);
    const directory = await mkdtemp(join(tmpdir(), 'ndt-import-webp-'));
    try {
        return await executeBatch(manifest, {
            api,
            client,
            directory,
            checkpoint,
            stdout,
            stderr,
        });
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}
