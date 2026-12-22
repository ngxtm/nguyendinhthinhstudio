import assert from 'node:assert/strict';
import test from 'node:test';

import {
    ApiRequestError,
    ProductionAlbumApi,
    ProductionApiClient,
    applyApprovedTagBackfill,
    deterministicClientRequestId,
    executeApprovedAlbum,
    importJournalError,
    uploadPreparedImage,
} from './api.mjs';

const draftVersion = 'a'.repeat(64);
const editedVersion = 'b'.repeat(64);

function jsonResponse(status, body) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    });
}

test('pins API calls to production and sends the admin bearer token', async () => {
    const calls = [];
    const client = new ProductionApiClient({
        token: 'secret-token',
        fetchImpl: async (url, init) => {
            calls.push({ url: String(url), init });
            return jsonResponse(200, { ok: true });
        },
    });

    await client.request('/categories');

    assert.equal(calls[0].url, 'https://api.ndtstudio.site/categories');
    assert.equal(calls[0].init.headers.Authorization, 'Bearer secret-token');
    assert.throws(() => client.request('https://evil.example/categories'), /relative endpoint/);
});

test('waits for server retryAfter and retries a rate-limited request', async () => {
    const waits = [];
    let calls = 0;
    const now = Date.parse('2026-08-01T00:00:00.000Z');
    const client = new ProductionApiClient({
        token: 'secret-token',
        now: () => now,
        sleep: async (milliseconds) => waits.push(milliseconds),
        fetchImpl: async () => {
            calls += 1;
            if (calls === 1) {
                return jsonResponse(429, {
                    code: 'upload_rate_limited',
                    retryAfter: '2026-08-01T00:00:02.000Z',
                });
            }
            return jsonResponse(200, { outcome: 'ready' });
        },
    });

    await client.request('/images/upload-url', {
        method: 'POST',
        body: {},
        scope: 'upload_url',
    });

    assert.equal(calls, 2);
    assert.deepEqual(waits, [2000]);
});

test('uploads to a presigned URL without leaking the admin bearer token', async () => {
    const calls = [];
    const client = new ProductionApiClient({
        token: 'secret-token',
        fetchImpl: async (url, init) => {
            calls.push({ url: String(url), init });
            return new Response(null, { status: 200 });
        },
    });

    await client.putPresigned('https://r2.example.test/upload', Buffer.from('webp'));

    assert.equal(calls[0].init.headers.Authorization, undefined);
    assert.equal(calls[0].init.headers['Content-Type'], 'image/webp');
});

test('preserves the original upload UUID from album slug and WebP digest for legacy recovery', () => {
    const first = deterministicClientRequestId('album-slug', 'a'.repeat(64));
    const second = deterministicClientRequestId('album-slug', 'a'.repeat(64));

    assert.equal(first, second);
    assert.match(first, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test('runs ready -> PUT -> confirm and returns the consumed image', async () => {
    const events = [];
    const api = {
        presign: async (body) => {
            assert.equal(body.expectedAlbumStatus, 'draft');
            events.push('presign');
            return { outcome: 'ready', uploadId: 'upload-1', uploadUrl: 'https://r2/upload' };
        },
        putPresigned: async () => events.push('put'),
        confirm: async () => {
            events.push('confirm');
            return { outcome: 'consumed', image: { id: 'remote-image-1' } };
        },
        status: async () => assert.fail('status should not be needed'),
        waitUntil: async () => {},
    };

    const result = await uploadPreparedImage({
        api,
        albumId: 'album-1',
        albumSlug: 'album-slug',
        image: {
            id: 'image-1',
            sourceSha256: '2'.repeat(64),
            filename: 'photo.webp',
            fileSize: 100,
            processedSha256: 'a'.repeat(64),
            data: Buffer.from('webp'),
        },
    });

    assert.deepEqual(events, ['presign', 'put', 'confirm']);
    assert.equal(result.image.id, 'remote-image-1');
});

test('submits all approved image IDs, alt text and cover in one final request', async () => {
    const events = [];
    const api = {
        findAdminAlbumBySlug: async () => null,
        createAlbum: async (body) => {
            events.push(['create', body]);
            return {
                id: 'album-1',
                slug: body.slug,
                status: 'draft',
                images: [],
                classificationVersion: draftVersion,
            };
        },
        uploadPreparedImage: async ({ image }) => ({
            uploadId: `upload-${image.id}`,
            image: { id: `remote-${image.id}`, filename: image.filename },
        }),
        finalizeImport: async (id, body) => {
            events.push(['finalize', body]);
            return { id, status: 'published', coverImageId: body.coverImageId };
        },
    };
    const album = {
        title: 'Dạ Tiệc Đỏ',
        slug: 'da-tiec-do',
        shootDate: '2025-02-25',
        categoryIds: ['category-1'],
        tagSlugs: ['studio'],
        metaTitle: 'Dạ Tiệc Đỏ | NDTStudio',
        metaDescription: 'Bộ ảnh chân dung Dạ Tiệc Đỏ mang phong cách sang trọng tại NDTStudio.',
        coverFile: 'two.jpg',
        images: [
            {
                id: 'image-1',
                relativePath: 'one.jpg',
                filename: 'one.webp',
                altText: 'Ảnh một',
                fileSize: 100,
                processedSha256: '1'.repeat(64),
                data: Buffer.from('one'),
            },
            {
                id: 'image-2',
                relativePath: 'two.jpg',
                filename: 'two.webp',
                altText: 'Ảnh hai',
                fileSize: 100,
                processedSha256: '2'.repeat(64),
                data: Buffer.from('two'),
            },
        ],
    };

    await executeApprovedAlbum({ api, album, journalAlbum: { images: {} } });

    const createBody = events.find(([name]) => name === 'create')[1];
    assert.deepEqual(events.map(([name]) => name), ['create', 'finalize']);
    const approval = events[1][1];
    assert.equal('description' in createBody, false);
    assert.equal('description' in approval, false);
    assert.equal(approval.classificationVersion, draftVersion);
    assert.equal(approval.coverImageId, 'remote-image-2');
    assert.deepEqual(approval.images, [
        { id: 'remote-image-1', altText: 'Ảnh một' },
        { id: 'remote-image-2', altText: 'Ảnh hai' },
    ]);
});

test('checkpoints the remote album ID before attempting the first image upload', async () => {
    const journalAlbum = { images: {} };
    const checkpoints = [];
    const api = {
        findAdminAlbumBySlug: async () => null,
        createAlbum: async () => ({ id: 'album-created', classificationVersion: draftVersion }),
        uploadPreparedImage: async () => {
            throw new Error('upload interrupted');
        },
    };
    const album = {
        title: 'Checkpoint Album',
        slug: 'checkpoint-album',
        shootDate: '2026-08-02',
        categoryIds: ['category-1'],
        tagSlugs: ['studio'],
        metaTitle: 'Checkpoint Album | NDTStudio',
        metaDescription: 'Checkpoint test.',
        coverFile: 'one.jpg',
        images: [
            {
                id: 'image-1',
                relativePath: 'one.jpg',
                filename: 'one.webp',
                altText: 'Ảnh kiểm thử.',
                fileSize: 100,
                processedSha256: '1'.repeat(64),
                data: Buffer.from('one'),
            },
        ],
    };

    await assert.rejects(
        executeApprovedAlbum({
            api,
            album,
            journalAlbum,
            onProgress: async (state) => checkpoints.push(structuredClone(state)),
        }),
        /upload interrupted/,
    );

    assert.equal(checkpoints[0].remoteAlbumId, 'album-created');
    assert.equal(checkpoints[0].classificationVersion, draftVersion);
    assert.equal(journalAlbum.remoteAlbumId, 'album-created');
});

test('a draft without a version is checkpointed but never uploaded to', async () => {
    const journalAlbum = {};
    const api = {
        findAdminAlbumBySlug: async () => null,
        createAlbum: async () => ({ id: 'new' }),
        uploadPreparedImage: async () => assert.fail('unversioned upload'),
    };
    await assert.rejects(
        executeApprovedAlbum({ api, album: { slug: 'new', images: [{ id: 'i1' }] }, journalAlbum }),
        /album_classification_changed:new/,
    );
    assert.equal(journalAlbum.remoteAlbumId, 'new');
});

test('an edit during upload stops the import before changing the cover', async () => {
    const api = {
        findAdminAlbumBySlug: async () => null,
        createAlbum: async () => ({ id: 'a1', classificationVersion: draftVersion }),
        uploadPreparedImage: async () => ({ image: { id: 'uploaded' } }),
        finalizeImport: async () => {
            throw new ApiRequestError(409, { code: 'album_classification_changed' });
        },
    };
    const album = {
        slug: 'new',
        coverFile: 'a.jpg',
        images: [{ id: 'i1', relativePath: 'a.jpg' }],
    };
    await assert.rejects(
        executeApprovedAlbum({ api, album, journalAlbum: {} }),
        /album_classification_changed/,
    );
});

test('resuming a classification conflict never replaces the editor’s labels or publishes the draft', async () => {
    const album = {
        slug: 'first-light',
        tagSlugs: ['studio'],
        categoryIds: ['indoor'],
        coverFile: 'one.jpg',
        images: [{ id: 'i1', relativePath: 'one.jpg' }],
    };
    const draft = { id: 'album-1', classificationVersion: draftVersion, images: [] };
    let checkpoint;
    let published = false;
    const api = {
        findAdminAlbumBySlug: async () => null,
        createAlbum: async () => structuredClone(draft),
        getAdminAlbum: async () => structuredClone(draft),
        uploadPreparedImage: async () => {
            draft.images.push({ id: 'uploaded' });
            return { image: draft.images[0] };
        },
        finalizeImport: async (_, patch) => {
            draft.classificationVersion = editedVersion;
            if (patch.classificationVersion !== draft.classificationVersion) {
                throw new Error('album_classification_changed');
            }
            published = true;
            assert.fail('stale manifest accepted after re-reading the new version');
        },
    };
    const run = (journalAlbum) =>
        executeApprovedAlbum({
            api,
            album,
            journalAlbum,
            onProgress: async (state) => {
                checkpoint = structuredClone(state);
            },
        });

    await assert.rejects(run({ images: {} }), /album_classification_changed/);
    await assert.rejects(run({ ...checkpoint, outcome: 'failed' }), /album_classification_changed/);
    assert.equal(published, false);
});

test('an older checkpoint cannot rebase changed direct categories or tags', async () => {
    const album = { slug: 'sample', tagSlugs: ['studio'], categoryIds: ['indoor'], images: [] };
    for (const changes of [
        { tags: [{ tag: { slug: 'studio' } }, { tag: { slug: 'new' } }] },
        { categories: [{ id: 'indoor', source: 'parent' }] },
        { categories: [{ id: 'indoor' }] },
        { categories: undefined },
        { tags: [null, { slug: 'studio' }] },
        { tags: undefined },
        { classificationVersion: undefined },
        { classificationVersion: 'invalid' },
    ]) {
        const api = {
            getAdminAlbum: async () => ({
                id: 'album-1',
                classificationVersion: editedVersion,
                tags: [{ tag: { slug: 'studio' } }],
                categories: [{ id: 'indoor', source: 'manual' }],
                ...changes,
            }),
        };
        await assert.rejects(
            executeApprovedAlbum({ api, album, journalAlbum: { remoteAlbumId: 'album-1' } }),
            /album_classification_changed/,
        );
    }
});

test('resumes a matching older journal with inherited categories and clears its stale error', async () => {
    const checkpoints = [];
    const journalAlbum = {
        remoteAlbumId: 'album-1',
        outcome: 'failed',
        lastError: 'Production API request failed with HTTP 401',
        images: {
            'image-1': { remoteImageId: 'remote-image-1', outcome: 'consumed' },
        },
    };
    const api = {
        getAdminAlbum: async () => ({
            id: 'album-1',
            status: 'draft',
            deleteStatus: 'active',
            title: album.title,
            slug: album.slug,
            shootDate: album.shootDate,
            metaTitle: album.metaTitle,
            metaDescription: album.metaDescription,
            classificationVersion: draftVersion,
            tags: [{ tag: { slug: 'portrait' } }, { slug: 'studio' }],
            categories: [
                { id: 'category-2', source: 'manual' },
                { id: 'parent', source: 'parent' },
                { id: 'category-1', source: 'manual' },
            ],
            images: [{ id: 'remote-image-1', filename: 'one.webp', altText: null }],
        }),
        finalizeImport: async (id, approval) => {
            assert.equal(checkpoints[0]?.classificationVersion, draftVersion);
            assert.equal(approval.classificationVersion, draftVersion);
            return { id, status: 'published', coverImageId: approval.coverImageId };
        },
    };
    const album = {
        title: 'Recovered Album',
        slug: 'recovered-album',
        shootDate: '2026-08-02',
        categoryIds: ['category-1', 'category-2'],
        tagSlugs: ['studio', 'portrait'],
        metaTitle: 'Recovered Album | NDTStudio',
        metaDescription: 'Recovered album test.',
        coverFile: 'one.jpg',
        images: [
            {
                id: 'image-1',
                relativePath: 'one.jpg',
                filename: 'one.webp',
                altText: 'Ảnh kiểm thử.',
            },
        ],
    };

    const incomplete = await api.getAdminAlbum();
    delete incomplete.images[0].altText;
    await assert.rejects(
        executeApprovedAlbum({
            api: { getAdminAlbum: async () => incomplete },
            album,
            journalAlbum: structuredClone(journalAlbum),
        }),
        /album_import_content_changed/,
    );
    await executeApprovedAlbum({
        api,
        album,
        journalAlbum,
        onProgress: async (state) => checkpoints.push(structuredClone(state)),
    });

    assert.equal(journalAlbum.outcome, 'published');
    assert.equal('lastError' in journalAlbum, false);
});

test('resuming a published import only accepts an exact match and never writes', async () => {
    const album = {
        title: 'Portrait', slug: 'portrait', shootDate: '2026-07-01', tagSlugs: [], categoryIds: [],
        images: [{ id: 'source', relativePath: 'a.jpg', altText: 'Portrait photo' }], coverFile: 'a.jpg',
    };
    const published = {
        id: 'album', title: album.title, slug: album.slug, shootDate: '2026-07-01T00:00:00.000Z',
        status: 'published', deleteStatus: 'active', classificationVersion: draftVersion,
        tags: [], categories: [], coverImageId: 'photo', images: [{ id: 'photo', altText: 'Portrait photo' }],
    };
    for (const legacy of [true, false]) {
        for (const outcome of ['published', 'failed']) {
            const run = (changes) => executeApprovedAlbum({
                api: { getAdminAlbum: async () => ({ ...published, ...changes }) },
                album,
                journalAlbum: {
                    remoteAlbumId: 'album', outcome,
                    ...(legacy ? {} : { classificationVersion: draftVersion }),
                    images: { source: { remoteImageId: 'photo' } },
                },
            });
            assert.equal((await run({})).outcome, 'published');
            for (const edit of [
                { deleteStatus: 'deleting' }, { status: 'scheduled' }, { title: 'Changed' },
                { metaTitle: 'Changed' }, { coverImageId: 'other' }, { images: [] },
                { images: [{ id: 'photo', altText: 'Edited' }] },
                { tags: [{ slug: 'new' }] }, { categories: [{ id: 'new', source: 'manual' }] },
            ]) await assert.rejects(run(edit), /album_(import|image|classification)_/);
        }
    }
});

test('a moved image on a resumed draft cannot receive alt text', async () => {
    const album = { title: 'A', slug: 'a', categoryIds: [], tagSlugs: [], coverFile: 'a.jpg',
        images: [{ id: 'a', relativePath: 'a.jpg', altText: 'Approved' }] };
    const api = {
        getAdminAlbum: async () => ({ ...album, id: 'a', status: 'draft', deleteStatus: 'active',
            classificationVersion: draftVersion, tags: [], categories: [], images: [] }),
        updateImage: async () => assert.fail('modified another album'),
    };
    const journalAlbum = { remoteAlbumId: 'a', images: { a: { remoteImageId: 'moved' } } };
    await assert.rejects(executeApprovedAlbum({ api, album, journalAlbum }), /album_image_membership_mismatch/);
});

test('preserves a recognized conflict code without copying arbitrary API data into the journal', async () => {
    const api = new ProductionAlbumApi(new ProductionApiClient({
        token: 'fixture',
        fetchImpl: async (url, init) => {
            assert.equal(url.pathname, '/albums/id/finalize-import');
            assert.equal(init.method, 'PATCH');
            return jsonResponse(409, { code: 'album_classification_changed', message: 'untrusted detail' });
        },
    }));
    await assert.rejects(api.finalizeImport('id', {}), (error) =>
        error instanceof ApiRequestError && /album_classification_changed/.test(error.message) &&
        !error.message.includes('untrusted detail'));
    assert.doesNotMatch(new ApiRequestError(409, { code: 'untrusted detail' }).message, /untrusted/);
    assert.equal(importJournalError(new Error('untrusted detail')), 'album_import_failed');
    assert.equal(importJournalError(new Error('upload_expired:private detail')), 'upload_expired');
    assert.equal(importJournalError(new Error('album_import_content_changed:private detail')), 'album_import_content_changed');
});

test('creates an approved new tag and merges it into matching old albums', async () => {
    const events = [];
    const api = {
        getTags: async () => [{ id: 'existing', name: 'Studio', slug: 'studio' }],
        createTag: async (tag) => {
            events.push(['create-tag', tag]);
            return { id: 'tag-new', ...tag };
        },
        findAdminAlbumBySlug: async (slug) => ({
            id: `id-${slug}`,
            slug,
            classificationVersion: draftVersion,
            deleteStatus: 'active',
            tags: [{ id: 'existing', slug: 'studio' }],
        }),
        updateAlbum: async (id, body) => {
            events.push(['update-album', id, body]);
            return {
                id,
                classificationVersion: editedVersion,
                tags: [{ tag: { id: 'tag-new', slug: 'anh-den-do' } }, { id: 'existing', slug: 'studio' }],
            };
        },
    };

    const result = await applyApprovedTagBackfill({
        api,
        entries: [
            {
                tag: { name: 'Ánh Đèn Đỏ', slug: 'anh-den-do' },
                albumSlugs: ['da-tiec-do', 'scarlet-trace'],
            },
        ],
    });

    assert.deepEqual(events[0], ['create-tag', { name: 'Ánh Đèn Đỏ', slug: 'anh-den-do' }]);
    assert.deepEqual(events[1], [
        'update-album',
        'id-da-tiec-do',
        { addTags: [{ id: 'tag-new', slug: 'anh-den-do' }], classificationVersion: draftVersion },
    ]);
    assert.equal(result.updatedAlbums, 2);
});

test('backfill rejects a receipt with the right slug and the wrong tag ID', async () => {
    const tag = { name: 'Light', slug: 'light' };
    const album = { id: 'a', slug: 'old', deleteStatus: 'active', tags: [], classificationVersion: draftVersion };
    const checkpoints = [];
    await assert.rejects(applyApprovedTagBackfill({
        api: {
            getTags: async () => [{ ...tag, id: 'approved' }],
            findAdminAlbumBySlug: async () => album,
            updateAlbum: async () => ({
                ...album, classificationVersion: editedVersion,
                tags: [{ tag: { id: 'replacement', slug: tag.slug } }],
            }),
        },
        entries: [{ tag, albumSlugs: ['old'] }],
        onProgress: async (state) => checkpoints.push(structuredClone(state)),
    }), /tag_backfill_receipt_invalid/);
    assert.equal(checkpoints.at(-1).albums[0].done, false);
});
