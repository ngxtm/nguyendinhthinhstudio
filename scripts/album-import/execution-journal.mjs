import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { validVersion } from './album-snapshot.mjs';
import { loadJournal, saveJournal } from './journal.mjs';
import { computeApprovalDigest } from './manifest.mjs';
import { PRODUCTION_ORIGIN } from './constants.mjs';

function verifyApproval(manifest) {
    if (
        manifest?.approval?.productionOrigin !== PRODUCTION_ORIGIN ||
        manifest.approval.digest !== computeApprovalDigest(manifest)
    ) {
        throw new Error('approval digest is missing or stale');
    }
}

// Rebuild the only permitted edit from the original. Comparing the complete
// objects also catches edits to fields excluded from the approval digest.
function missingAlts(previous, manifest) {
    verifyApproval(previous);
    const expected = structuredClone(previous);
    expected.approval = manifest.approval;
    const byAlbum = new Map();
    for (const [index, album] of expected.albums.entries()) {
        const blanks = new Map();
        for (const [position, image] of album.images.entries()) {
            if (
                image.altText != null &&
                (typeof image.altText !== 'string' || image.altText.trim())
            )
                continue;
            blanks.set(image.id, image.altText ?? null);
            image.altText = manifest.albums[index]?.images[position]?.altText;
        }
        if (blanks.size) byAlbum.set(album.slug, blanks);
    }
    if (!byAlbum.size || !isDeepStrictEqual(expected, manifest)) {
        throw new Error('alt recovery may only fill missing alt text');
    }
    return byAlbum;
}

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isId = (value) => typeof value === 'string' && value.trim() !== '';
const isCount = (value) => Number.isSafeInteger(value) && value >= 0;

function checkAlbumState(album, state) {
    const invalid = () => new Error('invalid album checkpoint');
    if (!album || !isRecord(state) || !isRecord(state.images)) throw invalid();
    if (state.classificationVersion !== undefined && !validVersion(state.classificationVersion))
        throw invalid();
    if (state.remoteAlbumId !== undefined && !isId(state.remoteAlbumId)) throw invalid();
    if (
        !state.remoteAlbumId &&
        (state.outcome === 'published' ||
            state.wasPublished ||
            state.coverImageId ||
            state.classificationVersion ||
            Object.keys(state.images).length)
    )
        throw invalid();

    const ids = new Set(album.images.map((image) => image.id));
    for (const [id, image] of Object.entries(state.images)) {
        if (!ids.has(id) || !isRecord(image)) throw invalid();
        if (
            (image.remoteImageId !== undefined || image.uploadId || image.outcome === 'consumed') &&
            !isId(image.remoteImageId)
        )
            throw invalid();
    }
}

async function loadCheckpoint(path, manifest) {
    const absent = Symbol('absent');
    const journal = await loadJournal(path, absent);
    if (journal === absent) return null;
    if (journal?.manifestDigest !== manifest.approval.digest) {
        throw new Error('journal manifest digest does not match approved manifest');
    }
    const summary = journal.tagBackfill;
    if (
        journal.schemaVersion !== 1 ||
        !isRecord(journal.albums) ||
        (summary != null && (!isCount(summary.createdTags) || !isCount(summary.updatedAlbums))) ||
        (journal.backfillProgress !== undefined &&
            (summary || !manifest.tagBackfill?.length || !isRecord(journal.backfillProgress)))
    ) {
        throw new Error('invalid import journal');
    }
    const albums = new Map(manifest.albums.map((album) => [album.slug, album]));
    for (const [slug, state] of Object.entries(journal.albums)) {
        checkAlbumState(albums.get(slug), state);
    }
    return journal;
}

export async function openExecutionJournal(manifest, previous) {
    verifyApproval(manifest);
    const blanks = previous === undefined ? new Map() : missingAlts(previous, manifest);
    const originalPath = manifest.journalPath ?? `${manifest.sourceRoot}.album-import-journal.json`;
    const original = await loadCheckpoint(originalPath, previous ?? manifest);
    let journalPath = originalPath;
    let journal = original;
    let createOnly = false;
    if (previous) {
        if (!original) throw new Error('alt recovery requires the original journal');
        const sourceDigest = createHash('sha256').update(JSON.stringify(original)).digest('hex');
        journalPath = originalPath + '.alt-recovery.json';
        journal = await loadCheckpoint(journalPath, manifest);
        if (journal && journal.recoveredFrom !== sourceDigest) {
            throw new Error('alt recovery source journal changed');
        }
        if (!journal) {
            createOnly = true;
            journal = {
                ...original,
                recoveredFrom: sourceDigest,
                manifestDigest: manifest.approval.digest,
            };
        }
    }
    journal ??= {
        schemaVersion: 1,
        manifestDigest: manifest.approval.digest,
        albums: {},
        tagBackfill: null,
    };
    journal.albums = Object.assign(Object.create(null), journal.albums);
    return {
        journalPath,
        journal,
        blanks,
        async save() {
            await saveJournal(journalPath, journal, { createOnly });
            createOnly = false;
        },
    };
}
