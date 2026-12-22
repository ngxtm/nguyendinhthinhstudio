import { createHash } from 'node:crypto';

function requestUuid(identity) {
    const bytes = createHash('sha256').update(identity).digest().subarray(0, 16);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = bytes.toString('hex');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// Only used to recognize an existing request from the original importer.
export function deterministicClientRequestId(albumSlug, processedSha256) {
    if (!/^[0-9a-f]{64}$/.test(processedSha256)) {
        throw new TypeError('processedSha256 must be lowercase SHA-256');
    }
    return requestUuid(`${albumSlug}\0${processedSha256}`);
}

export function sourceRequestId(albumId, image) {
    // Encoding discards EXIF. Keep the approved source identity separate
    // from the digest of the actual bytes checked by the upload service.
    return requestUuid(JSON.stringify(['album-source-v2', albumId, image.id, image.sourceSha256]));
}

// Old sequential imports could write several captions to the same image.
// Keep that image on the source its caption actually matches. Only the
// missing images need local files. Reconciliation verifies their receipts
// against the encoded files before this tentative split can be saved.
export async function splitSharedUploads(api, album, journal, blanks) {
    const groups = new Map();
    for (const image of album.images) {
        const id = journal.images[image.id]?.remoteImageId;
        if (!id) continue;
        if (!groups.has(id)) groups.set(id, []);
        groups.get(id).push(image);
    }
    const duplicates = [...groups.entries()].filter(([, sources]) => sources.length > 1);
    if (!duplicates.length) return;
    const remote = await api.getAdminAlbum(journal.remoteAlbumId);
    for (const [id, sources] of duplicates) {
        const existing = remote.images?.find((image) => image.id === id);
        if (
            remote.status !== 'draft' ||
            !existing ||
            sources.some((source) => journal.images[source.id].clientRequestId)
        ) {
            throw new Error(`album_image_membership_mismatch:${album.slug}`);
        }
        const retained =
            sources.find((source) => source.altText === existing.altText) ??
            sources.find((source) => blanks?.get(source.id) === existing.altText) ??
            sources[0];
        for (const source of sources) {
            if (source === retained) continue;
            journal.images[source.id] = {
                legacyDuplicate: journal.images[source.id],
                clientRequestId: sourceRequestId(journal.remoteAlbumId, source),
            };
        }
    }
}

// The old importer uploaded sequentially. At most the first uncheckpointed
// source can have a committed result whose response never reached the journal.
export function reconcileDraftUploads(album, journal, remote) {
    const receipts = new Map((remote.importUploads ?? []).map((row) => [row.clientRequestId, row]));
    const images = Object.assign(Object.create(null), journal.images);
    const retained = new Map();
    for (const state of Object.values(images)) {
        if (state.remoteImageId) retained.set(state.remoteImageId, state);
    }
    let pending = false;
    let replay;
    const mismatch = () => new Error(`album_image_membership_mismatch:${album.slug}`);
    for (const image of album.images) {
        const state = images[image.id];
        if (state?.remoteImageId) continue;
        const sourceKey = sourceRequestId(remote.id, image);
        const legacyKey =
            image.processedSha256 &&
            deterministicClientRequestId(album.slug, image.processedSha256);
        const legacy = receipts.get(legacyKey);
        const duplicate = state?.legacyDuplicate;
        if (duplicate) {
            if (
                !legacy?.id ||
                legacy.resultImageId !== duplicate.remoteImageId ||
                legacy.id !== duplicate.uploadId ||
                legacy.id !== retained.get(duplicate.remoteImageId)?.uploadId ||
                state.clientRequestId !== sourceKey
            ) {
                throw mismatch();
            }
        }
        const savedKey = images[image.id]?.clientRequestId;
        if (savedKey && savedKey !== sourceKey && savedKey !== legacyKey) throw mismatch();
        if (pending) continue;
        pending = true;
        const reusable = legacy && !retained.has(legacy.resultImageId);
        const requestId = savedKey ?? (reusable ? legacyKey : sourceKey);
        const receipt = receipts.get(requestId);
        if (!receipt) continue;
        if (receipt.resultImageId) {
            if (retained.has(receipt.resultImageId)) throw mismatch();
            replay = { id: receipt.resultImageId, sourceId: image.id };
        }
        // Reissue the exact request so the server still verifies its fingerprint.
        images[image.id] = { ...images[image.id], clientRequestId: requestId };
    }
    return { images, replay };
}
