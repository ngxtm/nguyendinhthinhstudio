import { reconcileDraftUploads, sourceRequestId } from './upload-identity.mjs';
export { deterministicClientRequestId } from './upload-identity.mjs';

import { PRODUCTION_ORIGIN } from './constants.mjs';
import { readStagedWebp } from './images.mjs';
import { approvedMetadata, remoteCoverId, validVersion, verifyResume } from './album-snapshot.mjs';
export { applyApprovedTagBackfill } from './backfill.mjs';

const RATE_LIMITS = Object.freeze({
    upload_url: { limit: 60, windowMs: 10 * 60 * 1000 },
    confirm_upload: { limit: 60, windowMs: 10 * 60 * 1000 },
    upload_status: { limit: 120, windowMs: 60 * 1000 },
});

const defaultSleep = (milliseconds) =>
    new Promise((resolve) => setTimeout(resolve, Math.max(0, milliseconds)));

// Only known machine codes may travel from an API response into the journal.
const journalCodes = new Set([
    'album_classification_changed',
    'album_cover_unresolved',
    'album_image_membership_mismatch',
    'album_import_content_changed',
    'album_import_inactive',
    'album_import_receipt_invalid',
    'album_slug_exists_without_journal',
    'album_upload_in_progress',
    'image_encode_failed',
    'image_filename_invalid',
    'image_output_bytes_exceeded',
    'image_output_dimensions_invalid',
    'image_output_sha256_invalid',
    'invalid_api_response',
    'source_digest_mismatch',
    'unknown_album_category',
    'unexpected_upload_response',
    'upload_abandoned',
    'upload_decode_failed',
    'upload_digest_mismatch',
    'upload_dispatch_rejected',
    'upload_expired',
    'upload_failed',
    'upload_presign_failed',
    'upload_request_conflict',
    'upload_result_deleted',
    'upload_result_unavailable',
    'upload_session_gone',
    'upload_source_changed',
]);

export class ApiRequestError extends Error {
    constructor(status, data) {
        const code = journalCodes.has(data?.code) ? data.code : undefined;
        super(`Production API request failed with HTTP ${status}${code ? ' ' + code : ''}`);
        this.code = code;
        this.name = 'ApiRequestError';
        this.status = status;
    }
}

// Transport and parser exceptions can include response text, file paths or
// signed URLs. Never serialize their messages, even after pattern redaction.
export function importJournalError(error) {
    if (error instanceof ApiRequestError) return error.message;
    if (error?.code === 'ENOENT') return 'source_file_missing';
    const code = error instanceof Error ? error.message.split(':', 1)[0] : undefined;
    return journalCodes.has(code) ? code : 'album_import_failed';
}

class SlidingWindowLimiter {
    constructor({ now, sleep }) {
        this.now = now;
        this.sleep = sleep;
        this.events = new Map();
    }

    async wait(scope) {
        const policy = RATE_LIMITS[scope];
        if (!policy) return;
        for (;;) {
            const now = this.now();
            const events = (this.events.get(scope) ?? []).filter(
                (timestamp) => now - timestamp < policy.windowMs,
            );
            if (events.length < policy.limit) {
                events.push(now);
                this.events.set(scope, events);
                return;
            }
            await this.sleep(Math.max(1, events[0] + policy.windowMs - now));
        }
    }
}

export class ProductionApiClient {
    constructor({
        token,
        fetchImpl = fetch,
        now = Date.now,
        sleep = defaultSleep,
        origin = PRODUCTION_ORIGIN,
    } = {}) {
        if (!token?.trim()) throw new Error('NDT_ADMIN_ACCESS_TOKEN is required');
        if (origin !== PRODUCTION_ORIGIN) throw new Error('production origin is pinned');
        this.token = token;
        this.fetchImpl = fetchImpl;
        this.now = now;
        this.sleep = sleep;
        this.limiter = new SlidingWindowLimiter({ now, sleep });
    }

    request(endpoint, options = {}) {
        if (
            typeof endpoint !== 'string' ||
            !endpoint.startsWith('/') ||
            endpoint.startsWith('//')
        ) {
            throw new Error('Production API endpoint must be a relative endpoint');
        }
        return this.#request(endpoint, options);
    }

    async #request(endpoint, options) {
        const url = new URL(endpoint, PRODUCTION_ORIGIN);
        if (url.origin !== PRODUCTION_ORIGIN) throw new Error('Production API origin mismatch');
        const { scope, body, headers: inputHeaders, retry = true, ...requestOptions } = options;
        const headers = { ...inputHeaders, Authorization: `Bearer ${this.token}` };
        let requestBody = body;
        if (
            body !== undefined &&
            body !== null &&
            !Buffer.isBuffer(body) &&
            typeof body !== 'string'
        ) {
            requestBody = JSON.stringify(body);
            headers['Content-Type'] ??= 'application/json';
        }

        let serverFailures = 0;
        for (;;) {
            await this.limiter.wait(scope);
            let response;
            try {
                response = await this.fetchImpl(url, {
                    ...requestOptions,
                    headers,
                    body: requestBody,
                    redirect: 'error',
                });
            } catch (error) {
                if (!retry || serverFailures >= 2) throw error;
                serverFailures += 1;
                await this.sleep(250 * 2 ** (serverFailures - 1));
                continue;
            }
            const contentType = response.headers.get('content-type') ?? '';
            let data;
            try {
                data = contentType.includes('application/json')
                    ? await response.json()
                    : await response.text();
            } catch {
                if (response.ok) throw new Error('invalid_api_response');
                // Keep handling the HTTP status, including retryable 5xx and
                // authentication failures, even when the body is malformed.
                data = null;
            }
            if (
                (response.status === 429 && data?.code === 'upload_rate_limited') ||
                (response.status === 503 && data?.code === 'upload_rate_limit_unavailable')
            ) {
                const retryAt = Date.parse(data.retryAfter);
                if (!Number.isFinite(retryAt)) throw new ApiRequestError(response.status, data);
                await this.sleep(Math.max(0, retryAt - this.now()));
                continue;
            }
            if (retry && response.status >= 500 && response.status <= 599 && serverFailures < 2) {
                serverFailures += 1;
                await this.sleep(250 * 2 ** (serverFailures - 1));
                continue;
            }
            if (!response.ok) throw new ApiRequestError(response.status, data);
            return data;
        }
    }

    async putPresigned(uploadUrl, data) {
        const url = new URL(uploadUrl);
        if (url.protocol !== 'https:') throw new Error('presigned upload URL must use HTTPS');
        const response = await this.fetchImpl(url, {
            method: 'PUT',
            redirect: 'error',
            headers: { 'Content-Type': 'image/webp' },
            body: data,
        });
        if (!response.ok) throw new ApiRequestError(response.status, null);
    }

    async waitUntil(timestamp) {
        const target = Date.parse(timestamp);
        if (Number.isFinite(target)) await this.sleep(Math.max(0, target - this.now()));
    }
}

function terminalUploadError(response) {
    if (response.outcome === 'failed') return response.failureCode || response.code;
    if (['gone', 'deleted', 'unavailable'].includes(response.outcome)) return response.code;
    return null;
}

async function waitForConsumed(api, response, uploadId) {
    let current = response;
    for (;;) {
        if (current.outcome === 'consumed') return current;
        const failure = terminalUploadError(current);
        if (failure) throw new Error(failure);
        if (current.outcome === 'pending') {
            current = await api.confirm(uploadId);
            continue;
        }
        if (!['finalizing', 'retryable'].includes(current.outcome)) {
            throw new Error('unexpected_upload_response');
        }
        await api.waitUntil(current.retryAfter);
        current = await api.status(uploadId);
    }
}

export async function uploadPreparedImage({
    api,
    albumId,
    image,
    clientRequestId = sourceRequestId(albumId, image),
}) {
    const presign = await api.presign({
        clientRequestId,
        albumId,
        expectedAlbumStatus: 'draft',
        filename: image.filename.normalize('NFC'),
        contentType: 'image/webp',
        fileSize: image.fileSize,
        processedSha256: image.processedSha256,
    });
    if (presign.outcome === 'consumed') return presign;
    const failure = terminalUploadError(presign);
    if (failure) throw new Error(failure);
    if (presign.outcome === 'ready') {
        await api.putPresigned(presign.uploadUrl, image.data);
        return waitForConsumed(api, await api.confirm(presign.uploadId), presign.uploadId);
    }
    return waitForConsumed(api, presign, presign.uploadId);
}

function markPublished(journal, coverImageId) {
    journal.outcome = 'published';
    journal.coverImageId = coverImageId;
    delete journal.lastError;
    delete journal.wasPublished;
    return journal;
}

export async function inspectApprovedAlbum(api, album, journalAlbum, blanks) {
    if (journalAlbum.remoteAlbumId) {
        const remote = await api.getAdminAlbum(journalAlbum.remoteAlbumId);
        const draft =
            remote.status === 'draft' ? reconcileDraftUploads(album, journalAlbum, remote) : null;
        const checked = draft ? { ...journalAlbum, images: draft.images } : journalAlbum;
        const verified = verifyResume(album, checked, remote, draft?.replay, blanks);
        if (draft) journalAlbum.images = draft.images;
        return {
            ...verified,
            version: remote.classificationVersion,
            coverImageId: remote.coverImageId,
        };
    }
    if (journalAlbum.outcome === 'published' || journalAlbum.wasPublished) {
        throw new Error(`album_import_inactive:${album.slug}`);
    }
    const existing = await api.findAdminAlbumBySlug(album.slug);
    if (existing) throw new Error(`album_slug_exists_without_journal:${album.slug}`);
    return { published: false };
}

export async function executeApprovedAlbum({
    api,
    album,
    journalAlbum,
    inspection,
    onProgress = async () => {},
}) {
    journalAlbum.images = Object.assign(Object.create(null), journalAlbum.images);
    const snapshot = inspection ?? (await inspectApprovedAlbum(api, album, journalAlbum));
    if (journalAlbum.remoteAlbumId) {
        if (journalAlbum.classificationVersion === undefined) {
            // A legacy checkpoint can pin a version only after checking its approved content.
            journalAlbum.classificationVersion = snapshot.version;
            await onProgress(journalAlbum);
        }
        if (snapshot.published && !snapshot.repairs?.size) {
            return markPublished(journalAlbum, snapshot.coverImageId);
        }
    } else {
        const draft = await api.createAlbum({ ...approvedMetadata(album), status: 'draft' });
        journalAlbum.remoteAlbumId = draft.id;
        journalAlbum.classificationVersion = draft.classificationVersion;
        await onProgress(journalAlbum);
        if (!draft.id || !validVersion(draft.classificationVersion)) {
            throw new Error(`album_classification_changed:${album.slug}`);
        }
    }

    const albumId = journalAlbum.remoteAlbumId;
    for (const image of album.images) {
        const state = (journalAlbum.images[image.id] ??= {});
        if (state.remoteImageId) continue;
        const data = image.stagedPath ? await readStagedWebp(image) : image.data;
        if (!state.clientRequestId) {
            state.clientRequestId = sourceRequestId(albumId, image);
            await onProgress(journalAlbum);
        }
        const input = {
            albumId,
            clientRequestId: state.clientRequestId,
            image: { ...image, data },
        };
        const result = api.uploadPreparedImage
            ? await api.uploadPreparedImage(input)
            : await uploadPreparedImage({ api, ...input });
        state.uploadId = result.uploadId;
        state.remoteImageId = result.image.id;
        state.outcome = 'consumed';
        await onProgress(journalAlbum);
    }

    const images = album.images.map((image) => {
        const id = journalAlbum.images[image.id].remoteImageId;
        const approved = { id, altText: image.altText };
        if (snapshot.repairs?.has(image.id))
            approved.expectedBlankAlt = snapshot.repairs.get(image.id);
        return approved;
    });
    if (new Set(images.map(({ id }) => id).filter(Boolean)).size !== album.images.length) {
        throw new Error(`album_image_membership_mismatch:${album.slug}`);
    }
    const coverImageId = remoteCoverId(album, journalAlbum);
    if (!coverImageId) throw new Error(`album_cover_unresolved:${album.slug}`);
    const receipt = await api.finalizeImport(albumId, {
        ...approvedMetadata(album),
        ...(snapshot.repairs && { expectedStatus: snapshot.published ? 'published' : 'draft' }),
        classificationVersion: journalAlbum.classificationVersion,
        coverImageId,
        images,
    });
    if (
        receipt?.id !== albumId ||
        receipt?.status !== 'published' ||
        receipt.coverImageId !== coverImageId
    ) {
        throw new Error(`album_import_receipt_invalid:${album.slug}`);
    }
    return markPublished(journalAlbum, coverImageId);
}

export class ProductionAlbumApi {
    constructor(client) {
        this.client = client;
    }

    async findAdminAlbumBySlug(slug) {
        try {
            return await this.client.request(`/albums/admin/slug/${encodeURIComponent(slug)}`);
        } catch (error) {
            if (error instanceof ApiRequestError && error.status === 404) return null;
            throw error;
        }
    }

    createAlbum(body) {
        return this.client.request('/albums', { method: 'POST', body });
    }

    getAdminAlbum(id) {
        return this.client.request(`/albums/admin/${encodeURIComponent(id)}?importUploads=true`);
    }

    updateAlbum(id, body) {
        return this.client.request(`/albums/${encodeURIComponent(id)}`, {
            method: 'PATCH',
            body,
            retry: false,
        });
    }

    finalizeImport(id, body) {
        return this.client.request(`/albums/${encodeURIComponent(id)}/finalize-import`, {
            method: 'PATCH',
            body,
        });
    }

    getTags() {
        return this.client.request('/tags');
    }

    createTag(body) {
        return this.client.request('/tags', { method: 'POST', body, retry: false });
    }

    presign(body) {
        return this.client.request('/images/upload-url', {
            method: 'POST',
            body,
            scope: 'upload_url',
        });
    }

    confirm(uploadId) {
        return this.client.request('/images/confirm-upload', {
            method: 'POST',
            body: { uploadId },
            scope: 'confirm_upload',
        });
    }

    status(uploadId) {
        return this.client.request(`/images/upload-sessions/${encodeURIComponent(uploadId)}`, {
            scope: 'upload_status',
        });
    }

    putPresigned(url, data) {
        return this.client.putPresigned(url, data);
    }

    waitUntil(timestamp) {
        return this.client.waitUntil(timestamp);
    }
}
