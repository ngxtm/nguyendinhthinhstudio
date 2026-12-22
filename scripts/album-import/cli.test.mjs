import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs, { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import sharp from 'sharp';

import {
    formatPartMetaDescription,
    formatPartMetaTitle,
    formatPartTitle,
    parseCliArgs,
    runCli,
    validateAndApproveManifest,
} from '../import-ndt-albums.mjs';
import { scanSourceToManifest } from './scanner.mjs';
import { computeApprovalDigest } from './manifest.mjs';
import { deterministicClientRequestId } from './api.mjs';
import { prepareWebp } from './images.mjs';

test('parses command and named flags without accepting positional production shortcuts', () => {
    assert.deepEqual(
        parseCliArgs([
            'scan',
            '--source',
            'C:\\photos',
            '--manifest',
            'manifest.json',
            '--gap-minutes',
            '120',
        ]),
        {
            command: 'scan',
            flags: {
                source: 'C:\\photos',
                manifest: 'manifest.json',
                'gap-minutes': '120',
            },
        },
    );
});

test('keeps #1 and #2 in split album titles and SEO without duplicating the studio suffix', () => {
    assert.equal(formatPartTitle('Flower Light', 1, 2), 'Flower Light #1');
    assert.equal(formatPartTitle('Flower Light', 2, 2), 'Flower Light #2');
    assert.equal(
        formatPartMetaTitle('Flower Light | NDTStudio', 1, 2),
        'Flower Light #1 | NDTStudio',
    );
    assert.equal(
        formatPartMetaDescription('Bộ ảnh Flower Light tại NDTStudio.', 2, 2),
        'Bộ ảnh Flower Light tại NDTStudio. Phần 2.',
    );
});

test('scan writes a draft manifest, skips PSD, and never calls production', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'ndt-scan-'));
    const sourceRoot = join(directory, 'source');
    const manifestPath = join(directory, 'manifest.json');
    try {
        await mkdir(sourceRoot);
        await writeFile(join(sourceRoot, 'Ảnh 1.jpg'), Buffer.from('jpeg-fixture'));
        await writeFile(join(sourceRoot, 'NDT_1463.psd'), Buffer.from('psd-fixture'));
        const inspectImage = async () => ({
            capturedAt: '2025-02-25T10:00:00.000Z',
            width: 3000,
            height: 2000,
        });

        const summary = await scanSourceToManifest({
            sourceRoot,
            manifestPath,
            inspectImage,
            createThumbnail: async () => ({
                outputPath: join(directory, 'thumbnail.webp'),
                contentType: 'image/webp',
            }),
        });
        const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));

        assert.equal(summary.jpegFiles, 1);
        assert.equal(summary.skippedFiles, 1);
        assert.equal(manifest.albums.length, 1);
        assert.deepEqual(manifest.albums[0].needsReview, ['ai_enrichment_required']);
        assert.deepEqual(manifest.skippedFiles, [
            { relativePath: 'NDT_1463.psd', reason: 'unsupported_psd' },
        ]);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('scan keeps one canonical JPEG and reports byte-identical copies', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'ndt-scan-duplicates-'));
    const sourceRoot = join(directory, 'source');
    const manifestPath = join(directory, 'manifest.json');
    try {
        await mkdir(sourceRoot);
        const bytes = Buffer.from('same-jpeg-bytes');
        await writeFile(join(sourceRoot, 'first.jpg'), bytes);
        await writeFile(join(sourceRoot, 'copy.jpg'), bytes);

        const summary = await scanSourceToManifest({
            sourceRoot,
            manifestPath,
            inspectImage: async () => ({
                capturedAt: '2025-02-25T10:00:00.000Z',
                width: 3000,
                height: 2000,
            }),
            createThumbnail: async ({ outputPath }) => {
                await writeFile(outputPath, Buffer.from('thumbnail'));
                return { outputPath, contentType: 'image/webp' };
            },
        });
        const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
        const images = manifest.albums.flatMap((album) => album.images);

        assert.equal(summary.jpegFiles, 2);
        assert.equal(summary.uniqueJpegs, 1);
        assert.equal(images.length, 1);
        assert.deepEqual(
            manifest.skippedFiles.filter((entry) => entry.reason === 'duplicate_sha256'),
            [
                {
                    relativePath: 'first.jpg',
                    reason: 'duplicate_sha256',
                    duplicateOf: 'copy.jpg',
                },
            ],
        );
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('scan keeps missing-EXIF images unassigned instead of creating singleton albums', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'ndt-scan-unassigned-'));
    const sourceRoot = join(directory, 'source');
    const manifestPath = join(directory, 'manifest.json');
    try {
        await mkdir(sourceRoot);
        await writeFile(join(sourceRoot, 'social-1.jpg'), Buffer.from('social-image-1'));
        await writeFile(join(sourceRoot, 'social-2.jpg'), Buffer.from('social-image-2'));

        await scanSourceToManifest({
            sourceRoot,
            manifestPath,
            inspectImage: async () => ({ capturedAt: null, width: 1080, height: 1350 }),
            createThumbnail: async ({ outputPath }) => {
                await writeFile(outputPath, Buffer.from('thumbnail'));
                return { outputPath, contentType: 'image/webp' };
            },
        });
        const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));

        assert.equal(manifest.albums.length, 0);
        assert.equal(manifest.unassignedImages.length, 2);
        assert.deepEqual(
            manifest.unassignedImages.map((image) => image.reviewReasons),
            [['missing_exif_date'], ['missing_exif_date']],
        );
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('validation refuses review issues and does not create an approval', async () => {
    const manifest = {
        schemaVersion: 1,
        productionOrigin: 'https://api.ndtstudio.site',
        sourceRoot: 'C:\\photos',
        albums: [
            {
                title: 'Session 1',
                slug: 'session-1',
                shootDate: '2025-02-25',
                coverFile: 'one.jpg',
                images: [
                    {
                        id: 'one',
                        relativePath: 'one.jpg',
                        normalizedFilename: 'one.jpg',
                        capturedAt: '2025-02-25T10:00:00.000Z',
                        altText: '',
                    },
                ],
                needsReview: ['ai_enrichment_required'],
            },
        ],
        skippedFiles: [],
        tagBackfill: [],
    };

    const result = validateAndApproveManifest(manifest);

    assert.equal(result.validation.valid, false);
    assert.equal(result.manifest.approval, undefined);
});

test('execute refuses before network access without explicit flag, approval, and token', async () => {
    const messages = [];
    const result = await runCli(['execute', '--manifest', 'missing.json'], {
        env: {},
        stdout: (message) => messages.push(message),
        stderr: (message) => messages.push(message),
        fetchImpl: async () => assert.fail('network must not be called'),
    });

    assert.equal(result.exitCode, 2);
    assert.match(messages.join('\n'), /--execute-production is required/);
});

function approvedExecutionManifest(sourceRoot, albums, tagBackfill = []) {
    return validateAndApproveManifest(
        {
            schemaVersion: 1,
            productionOrigin: 'https://api.ndtstudio.site',
            sourceRoot,
            albums,
            unassignedImages: [],
            skippedFiles: [],
            tagBackfill,
        },
        { approve: true },
    ).manifest;
}

function executionAlbum({ slug, sourcePath }) {
    return {
        title: slug,
        slug,
        shootDate: '2026-08-02',
        categorySlugs: ['beauty'],
        tagSlugs: ['studio'],
        metaTitle: `${slug} | NDTStudio`,
        metaDescription: `Bộ ảnh ${slug} tại NDTStudio.`,
        coverFile: 'one.jpg',
        images: [
            {
                id: `image-${slug}`,
                sourcePath,
                sourceSha256: 'a'.repeat(64),
                relativePath: 'one.jpg',
                normalizedFilename: 'one.jpg',
                capturedAt: '2026-08-02T00:00:00.000Z',
                altText: 'Ảnh chân dung nghệ thuật tại NDTStudio.',
            },
        ],
        needsReview: [],
    };
}

async function importFixture(t) {
    const directory = await mkdtemp(join(tmpdir(), 'ndt-import-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const manifestPath = join(directory, 'manifest.json');
    const sourceRoot = join(directory, 'source');
    const journalPath = `${sourceRoot}.album-import-journal.json`;
    const messages = [];
    return {
        directory,
        sourceRoot,
        manifestPath,
        journalPath,
        messages,
        save: (manifest) => writeFile(manifestPath, JSON.stringify(manifest)),
        journal: async () => JSON.parse(await readFile(journalPath, 'utf8')),
        run: (fetchImpl, ...flags) =>
            runCli(['execute', '--manifest', manifestPath, '--execute-production', ...flags], {
                env: { NDT_ADMIN_ACCESS_TOKEN: 'fixture-admin' },
                stdout: (line) => messages.push(line),
                stderr: (line) => messages.push(line),
                fetchImpl,
            }),
    };
}

async function legacyAltFixture(t, status = 'published', blank = '') {
    const f = await importFixture(t);
    const album = executionAlbum({ slug: 'light', sourcePath: join(f.directory, 'gone.jpg') });
    const approved = approvedExecutionManifest(
        f.sourceRoot,
        [album],
        [{ tag: { name: 'Studio', slug: 'studio' }, albumSlugs: ['older'] }],
    );
    const previous = structuredClone(approved);
    previous.albums[0].images[0].altText = blank;
    previous.approval.digest = computeApprovalDigest(previous);
    const oldPath = join(f.directory, 'original.json');
    await writeFile(oldPath, JSON.stringify(previous));
    await f.save(approved);
    const checkpoint = {
        schemaVersion: 1,
        manifestDigest: previous.approval.digest,
        albums: {
            light: {
                remoteAlbumId: 'album',
                outcome: status === 'published' ? 'published' : 'failed',
                images: {
                    'image-light': {
                        remoteImageId: 'photo',
                        uploadId: 'upload',
                        outcome: 'consumed',
                    },
                },
            },
        },
        tagBackfill: { createdTags: 1, updatedAlbums: 1 },
    };
    await writeFile(f.journalPath, JSON.stringify(checkpoint));
    const remote = {
        ...album,
        id: 'album',
        status,
        deleteStatus: 'active',
        classificationVersion: 'a'.repeat(64),
        tags: [{ slug: 'studio' }],
        categories: [{ id: 'c', source: 'manual' }],
        coverImageId: status === 'published' ? 'photo' : null,
        images: [{ id: 'photo', altText: blank }],
    };
    const writes = [];
    const server = async (url, init) => {
        if (url.pathname === '/categories') return Response.json([{ id: 'c', slug: 'beauty' }]);
        if (url.pathname === '/albums/admin/album') return Response.json(remote);
        writes.push({ path: url.pathname, body: JSON.parse(init.body) });
        assert.equal(url.pathname, '/albums/album/finalize-import');
        remote.images[0].altText = JSON.parse(init.body).images[0].altText;
        remote.status = 'published';
        remote.coverImageId = 'photo';
        return Response.json({ id: 'album', status: 'published', coverImageId: 'photo' });
    };
    const recover = (fetchImpl = server) => f.run(fetchImpl, '--recover-missing-alt-from', oldPath);
    return { ...f, previous, oldPath, approved, checkpoint, remote, writes, server, recover };
}

test('explicit alt recovery preserves the old journal and completed backfill without the source JPEG', async (t) => {
    const f = await legacyAltFixture(t);
    assert.equal((await f.run(f.server)).exitCode, 2);
    assert.deepEqual(f.writes, []);
    const result = await f.recover();
    assert.equal(result.exitCode, 0, f.messages.join(' '));
    assert.equal(f.writes.length, 1);
    const { body } = f.writes[0];
    assert.equal(body.expectedStatus, 'published');
    assert.deepEqual(body.images, [
        {
            id: 'photo',
            altText: f.approved.albums[0].images[0].altText,
            expectedBlankAlt: '',
        },
    ]);
    assert.notEqual(result.journalPath, f.journalPath);
    const recovered = JSON.parse(await readFile(result.journalPath, 'utf8'));
    assert.equal(recovered.manifestDigest, f.approved.approval.digest);
    assert.deepEqual(recovered.tagBackfill, f.checkpoint.tagBackfill);
    assert.deepEqual(recovered.albums.light.images, f.checkpoint.albums.light.images);
    assert.equal((await f.recover()).exitCode, 0);
    assert.equal(f.writes.length, 1);
    assert.equal(await readFile(f.journalPath, 'utf8'), JSON.stringify(f.checkpoint));
});

test('a locked recovery journal retries the checkpoint without repeating the API write', async (t) => {
    const f = await legacyAltFixture(t);
    const rename = fs.rename;
    let locks = 2;
    const replacement = t.mock.method(fs, 'rename', async (from, to) => {
        if (to === f.journalPath + '.alt-recovery.json' && f.writes.length && locks > 0) {
            locks--;
            throw Object.assign(new Error('file temporarily in use'), { code: 'EPERM' });
        }
        return rename(from, to);
    });
    syncBuiltinESMExports();
    t.after(() => {
        replacement.mock.restore();
        syncBuiltinESMExports();
    });

    const result = await f.recover();
    assert.equal(result.exitCode, 0, f.messages.join(' '));
    assert.equal(locks, 0);
    const saved = JSON.parse(await readFile(result.journalPath, 'utf8'));
    assert.equal(saved.albums.light.altRecoveryComplete, true);
    assert.equal((await f.recover()).exitCode, 0);
    assert.equal(f.writes.length, 1);
    assert.deepEqual(await f.journal(), f.checkpoint);
    assert.deepEqual(
        (await fs.readdir(f.directory)).filter((name) => name.endsWith('.tmp')),
        [],
    );
});

test('a repaired draft survives a lost response and a later editor clearing the alt is not undone', async (t) => {
    const f = await legacyAltFixture(t, 'draft', '  ');
    const interrupted = await f.recover(async (url, init) => {
        const response = await f.server(url, init);
        return init.method === 'PATCH'
            ? new Response('{', { status: 200, headers: { 'Content-Type': 'application/json' } })
            : response;
    });
    assert.equal(interrupted.exitCode, 1, f.messages.join(' '));
    assert.equal(f.writes.length, 1);
    assert.equal(f.writes[0].body.expectedStatus, 'draft');
    assert.equal(f.writes[0].body.images[0].expectedBlankAlt, '  ');
    assert.equal((await f.recover()).exitCode, 0);
    assert.equal(f.writes.length, 1);
    f.remote.images[0].altText = '  ';
    assert.notEqual((await f.recover()).exitCode, 0);
    assert.equal(f.writes.length, 1);
    assert.deepEqual(await f.journal(), f.checkpoint);
});

test('draft recovery distinguishes the repaired blank from an unfinished upload', async (t) => {
    const f = await legacyAltFixture(t, 'draft', '');
    const extra = {
        ...f.approved.albums[0].images[0],
        id: 'other',
        relativePath: 'other.jpg',
        sourceSha256: 'b'.repeat(64),
        altText: 'Other caption',
    };
    for (const manifest of [f.previous, f.approved]) {
        manifest.albums[0].images.push(extra);
        manifest.approval.digest = computeApprovalDigest(manifest);
    }
    f.checkpoint.manifestDigest = f.previous.approval.digest;
    f.checkpoint.albums.light.images.other = {
        remoteImageId: 'other-photo',
        uploadId: 'other-upload',
        outcome: 'consumed',
    };
    f.remote.images.push({ id: 'other-photo', altText: null });
    await f.save(f.approved);
    await writeFile(f.oldPath, JSON.stringify(f.previous));
    await writeFile(f.journalPath, JSON.stringify(f.checkpoint));
    assert.equal((await f.recover()).exitCode, 0, f.messages.join(' '));
    assert.equal(f.writes[0].body.expectedStatus, 'draft');
    assert.deepEqual(f.writes[0].body.images, [
        { id: 'photo', altText: f.approved.albums[0].images[0].altText, expectedBlankAlt: '' },
        { id: 'other-photo', altText: 'Other caption', expectedBlankAlt: null },
    ]);
});

test('alt recovery verifies both approvals and only permits filling missing alt fields', async (t) => {
    for (const change of [
        (f) => {
            f.previous.albums[0].images[0].altText = 'Changed';
        },
        (f) => {
            f.previous.approval.productionOrigin = 'https://other.example';
        },
        (f) => {
            f.approved.albums[0].title = 'Changed';
        },
        (f) => {
            f.approved.albums[0].images[0].sourceSha256 = 'b'.repeat(64);
        },
        (f) => {
            f.approved.tagBackfill[0].albumSlugs = [];
        },
        (f) => {
            f.checkpoint.manifestDigest = 'b'.repeat(64);
        },
    ]) {
        const f = await legacyAltFixture(t);
        change(f);
        await f.save(validateAndApproveManifest(f.approved, { approve: true }).manifest);
        await writeFile(f.oldPath, JSON.stringify(f.previous));
        await writeFile(f.journalPath, JSON.stringify(f.checkpoint));
        let calls = 0;
        assert.equal(
            (
                await f.recover(async () => {
                    calls++;
                    return Response.json([]);
                })
            ).exitCode,
            2,
        );
        assert.equal(calls, 0);
        assert.deepEqual(await f.journal(), f.checkpoint);
    }
});

test('alt recovery refuses changed snapshots and never replaces the recovery journal', async (t) => {
    const f = await legacyAltFixture(t, 'published', null);
    f.remote.images[0].altText = 'Editor caption';
    assert.notEqual((await f.recover()).exitCode, 0);
    assert.deepEqual(f.writes, []);
    await assert.rejects(readFile(f.journalPath + '.alt-recovery.json'), { code: 'ENOENT' });
    f.remote.images[0].altText = null;
    const result = await f.recover();
    assert.equal(result.exitCode, 0);
    assert.equal(f.writes[0].body.images[0].expectedBlankAlt, null);
    const saved = await readFile(result.journalPath, 'utf8');
    f.approved.albums[0].images[0].altText = 'Other caption';
    await f.save(validateAndApproveManifest(f.approved, { approve: true }).manifest);
    assert.equal((await f.recover()).exitCode, 2);
    assert.equal(await readFile(result.journalPath, 'utf8'), saved);
    assert.equal(f.writes.length, 1);
});

test('a malformed checkpoint cannot skip a backfill or orphan a completed upload', async (t) => {
    for (const damage of [
        (state) => {
            state.schemaVersion = 2;
        },
        (state) => {
            state.tagBackfill = true;
        },
        (state) => {
            state.albums.light.images.foreign = { remoteImageId: 'unexpected' };
        },
        (state) => {
            state.albums.light.images['image-light'].remoteImageId = null;
        },
        (state) => {
            delete state.albums.light.remoteAlbumId;
        },
        (state) => {
            state.albums.light.coverImageId = 'different';
        },
    ]) {
        const f = await legacyAltFixture(t);
        damage(f.checkpoint);
        await writeFile(f.journalPath, JSON.stringify(f.checkpoint));
        assert.notEqual((await f.recover()).exitCode, 0);
        assert.deepEqual(f.writes, []);
        assert.deepEqual(await f.journal(), f.checkpoint);
        await assert.rejects(readFile(f.journalPath + '.alt-recovery.json'), { code: 'ENOENT' });
    }
});

test('cover approval, finalize and resume prefer the root path over a nested namesake', async (t) => {
    const f = await importFixture(t);
    const album = executionAlbum({ slug: 'light', sourcePath: 'missing.jpg' });
    const original = album.images[0];
    album.coverFile = 'Ảnh.jpg'.normalize('NFD');
    album.images = ['nested/Ảnh.jpg', 'Ảnh.jpg'].map((relativePath, index) => ({
        ...original,
        id: String(index),
        relativePath,
        normalizedFilename: 'Ảnh.jpg',
        sourceSha256: String(index).repeat(64),
        altText: `Photo ${index}`,
    }));
    const manifest = approvedExecutionManifest(f.sourceRoot, [album]);
    await f.save(manifest);
    await writeFile(
        f.journalPath,
        JSON.stringify({
            schemaVersion: 1,
            manifestDigest: manifest.approval.digest,
            albums: {
                light: {
                    remoteAlbumId: 'album',
                    images: {
                        0: { remoteImageId: 'nested' },
                        1: { remoteImageId: 'root' },
                    },
                },
            },
        }),
    );
    const writes = [];
    const fetchImpl = async (url, init) => {
        if (url.pathname === '/categories') return Response.json([{ id: 'c', slug: 'beauty' }]);
        if (url.pathname === '/albums/admin/album') {
            const published = writes.length > 0;
            return Response.json({
                ...album,
                id: 'album',
                status: published ? 'published' : 'draft',
                deleteStatus: 'active',
                classificationVersion: 'b'.repeat(64),
                coverImageId: published ? 'root' : null,
                tags: [{ slug: 'studio' }],
                categories: [{ id: 'c', source: 'manual' }],
                images: ['nested', 'root'].map((id, i) => ({
                    id,
                    altText: published ? `Photo ${i}` : null,
                })),
            });
        }
        assert.equal(url.pathname, '/albums/album/finalize-import');
        const { coverImageId } = JSON.parse(init.body);
        writes.push(coverImageId);
        return Response.json({ id: 'album', status: 'published', coverImageId });
    };
    assert.equal((await f.run(fetchImpl)).exitCode, 0);
    assert.deepEqual(writes, ['root']);
    assert.equal((await f.run(fetchImpl)).exitCode, 0);
    assert.deepEqual(writes, ['root']);

    const ambiguous = structuredClone(manifest);
    delete ambiguous.approval;
    ambiguous.albums[0].images[1].relativePath = 'other/Ảnh.jpg';
    const { validation } = validateAndApproveManifest(ambiguous, { approve: true });
    assert.equal(validation.valid, false);
    assert.match(validation.errors.join(' '), /coverFile/);
});

test('invalid finalize input cannot be approved or start a backfill, even with a legacy digest', async (t) => {
    const directory = await mkdtemp(join(tmpdir(), 'ndt-validate-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const manifestPath = join(directory, 'manifest.json');
    const sample = executionAlbum({ slug: 'light', sourcePath: join(directory, 'one.jpg') });
    const { approval, ...base } = approvedExecutionManifest(directory, [sample]);
    assert.ok(approval);
    base.tagBackfill = [{ tag: { name: 'New', slug: 'new' }, albumSlugs: [] }];
    const cases = [
        ['alt text', { images: [{ ...sample.images[0], altText: ' \t ' }] }],
        ['shootDate', { shootDate: '2026-08-02T00:00:00Z' }],
        ['shootDate', { shootDate: '2026-02-29' }],
        ['shootDate', { shootDate: '2026-04-31' }],
        ['shootDate', { shootDate: '0000-01-01' }],
        ['shootDate', { shootDate: '2026-07-01T00:00:00+07:00' }],
        ['categorySlugs', { categorySlugs: ['beauty', 'beauty'] }],
        ['tagSlugs', { tagSlugs: ['studio', 'studio'] }],
        ['tagSlugs', { tagSlugs: [null] }],
        ['sourceSha256', { images: [{ ...sample.images[0], sourceSha256: 'oops' }] }],
        [
            'image id',
            { images: [...sample.images, { ...sample.images[0], relativePath: 'two.jpg' }] },
        ],
    ];
    for (const [name, change] of cases) {
        const invalid = { ...base, albums: [{ ...sample, ...change }] };
        const { manifest, validation } = validateAndApproveManifest(invalid, { approve: true });
        assert.equal(validation.valid, false, name);
        assert.match(validation.errors.join(' '), new RegExp(name, 'i'));
        assert.equal(manifest.approval, undefined);

        invalid.approval = { ...approval, digest: computeApprovalDigest(invalid) };
        await writeFile(manifestPath, JSON.stringify(invalid));
        const requests = [];
        const result = await runCli(
            ['execute', '--manifest', manifestPath, '--execute-production'],
            {
                env: { NDT_ADMIN_ACCESS_TOKEN: 'fixture-admin' },
                stdout: () => {},
                stderr: () => {},
                fetchImpl: async (url) => {
                    requests.push(url.pathname);
                    return Response.json([], { status: 400 });
                },
            },
        );
        assert.equal(result.exitCode, 2, name);
        assert.deepEqual(requests, [], name);
    }
});

test('a tag backfill cannot change the same album being finalized by the batch', async (t) => {
    const f = await importFixture(t);
    const album = executionAlbum({ slug: 'light', sourcePath: 'photo.jpg' });
    const candidate = approvedExecutionManifest(
        f.sourceRoot,
        [album],
        [{ tag: { name: 'Community', slug: 'community' }, albumSlugs: [album.slug] }],
    );
    const result = validateAndApproveManifest(candidate, { approve: true });
    assert.equal(result.validation.valid, false);
    assert.match(result.validation.errors.join(' '), /tagBackfill.*light/);
    assert.equal(result.manifest.approval, undefined);
});

test('an invalid later backfill entry blocks approval and execution of the entire batch', async (t) => {
    const f = await importFixture(t);
    const album = executionAlbum({ slug: 'new', sourcePath: 'missing.jpg' });
    const base = approvedExecutionManifest(f.sourceRoot, [album]);
    const first = { tag: { name: 'One', slug: 'one' }, albumSlugs: ['old'] };
    const second = { name: 'Two', slug: 'two' };
    for (const invalid of [
        { tag: { name: ' ', slug: 'two' }, albumSlugs: [] },
        { tag: second, albumSlugs: 'old' },
        { tag: second, albumSlugs: ['old', 'old'] },
        { tag: second, albumSlugs: [null] },
        { tag: first.tag, albumSlugs: [] },
        { tag: { name: first.tag.name, slug: 'two' }, albumSlugs: [] },
    ]) {
        const legacy = { ...base, tagBackfill: [first, invalid] };
        const { validation } = validateAndApproveManifest(legacy, { approve: true });
        assert.equal(validation.valid, false);
        assert.match(validation.errors.join(' '), /tagBackfill/);
        legacy.approval.digest = computeApprovalDigest(legacy);
        await f.save(legacy);
        const requests = [];
        const result = await f.run(async (url) => {
            requests.push(url.pathname);
            return Response.json([]);
        });
        assert.equal(result.exitCode, 2);
        assert.deepEqual(requests, []);
    }
});

test('a replaced JPEG in the last album blocks earlier drafts, uploads and tag backfill', async (t) => {
    const directory = await mkdtemp(join(tmpdir(), 'ndt-execute-replaced-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const sourceRoot = join(directory, 'source');
    const manifestPath = join(directory, 'manifest.json');
    const sourcePath = join(directory, 'one.jpg');
    const jpeg = (width) =>
        sharp({ create: { width, height: 32, channels: 3, background: '#abcdef' } })
            .jpeg()
            .toBuffer();
    const original = await jpeg(45);
    await writeFile(sourcePath, original);
    const album = executionAlbum({ slug: 'first-light', sourcePath });
    album.images[0].sourceSha256 = createHash('sha256').update(original).digest('hex');
    const first = executionAlbum({ slug: 'first', sourcePath: join(directory, 'earlier.jpg') });
    await writeFile(first.images[0].sourcePath, original);
    first.images[0].sourceSha256 = album.images[0].sourceSha256;
    const manifest = approvedExecutionManifest(
        sourceRoot,
        [first, album],
        [{ tag: { name: 'One', slug: 'one' }, albumSlugs: ['old'] }],
    );
    await writeFile(manifestPath, JSON.stringify(manifest));
    await writeFile(sourcePath, await jpeg(68));

    const writes = [];
    const result = await runCli(['execute', '--manifest', manifestPath, '--execute-production'], {
        env: { NDT_ADMIN_ACCESS_TOKEN: 'fixture-admin' },
        stdout: () => {},
        stderr: () => {},
        fetchImpl: async (url, init) => {
            if (url.pathname === '/categories') {
                return Response.json([{ id: 'category', slug: 'beauty' }]);
            }
            if (init.method && init.method !== 'GET') writes.push([init.method, url.pathname]);
            if (url.pathname === '/tags') {
                return Response.json(
                    init.method === 'POST'
                        ? { id: 'one', name: 'One', slug: 'one' }
                        : [{ id: 'studio', name: 'Studio', slug: 'studio' }],
                );
            }
            if (url.pathname === '/albums/admin/slug/old' || url.pathname === '/albums/old') {
                return Response.json({
                    id: 'old',
                    slug: 'old',
                    status: 'published',
                    deleteStatus: 'active',
                    classificationVersion: 'b'.repeat(64),
                    tags: [],
                });
            }
            return Response.json({}, { status: 404 });
        },
    });
    assert.equal(result.exitCode, 1);
    assert.deepEqual(writes, []);
    const journal = JSON.parse(await readFile(result.journalPath, 'utf8'));
    assert.equal(journal.albums[album.slug].lastError, 'source_digest_mismatch');
    assert.doesNotMatch(JSON.stringify(journal), /one\.jpg|fixture-admin/);
});

async function identicalPixelsFixture(t, secondName) {
    const f = await importFixture(t);
    const album = executionAlbum({ slug: 'twins', sourcePath: '' });
    const images = [];
    for (const [index, name] of ['one.jpg', secondName].entries()) {
        const jpeg = await sharp({
            create: { width: 24, height: 18, channels: 3, background: '#abcdef' },
        })
            .withExif({ IFD0: { Artist: `Synthetic ${index}` } })
            .jpeg()
            .toBuffer();
        const folder = join(f.directory, String(index));
        await mkdir(folder);
        const sourcePath = join(folder, name);
        await writeFile(sourcePath, jpeg);
        images.push({
            ...album.images[0],
            id: `source-${index}`,
            normalizedFilename: name,
            sourcePath,
            sourceSha256: createHash('sha256').update(jpeg).digest('hex'),
            relativePath: `${index}/${name}`,
            altText: `Alt ${index}`,
        });
    }
    assert.notEqual(images[0].sourceSha256, images[1].sourceSha256);
    album.images = images;
    album.coverFile = images[1].relativePath;
    const manifest = approvedExecutionManifest(f.sourceRoot, [album]);
    await f.save(manifest);
    const remote = {
        ...album,
        id: 'draft',
        status: 'draft',
        deleteStatus: 'active',
        classificationVersion: 'a'.repeat(64),
        tags: [{ slug: 'studio' }],
        categories: [{ id: 'c', source: 'manual' }],
        images: [],
    };
    const requests = [];
    const uploads = new Map();
    const published = [];
    async function server(url, init) {
        if (url.pathname === '/categories') return Response.json([{ id: 'c', slug: 'beauty' }]);
        if (url.pathname === '/tags')
            return Response.json([{ id: 's', slug: 'studio', name: 'Studio' }]);
        if (url.pathname === '/albums/admin/slug/twins') return Response.json({}, { status: 404 });
        if (url.pathname === '/albums' || url.pathname === '/albums/admin/draft') {
            return Response.json({
                ...remote,
                importUploads: [...uploads.values()].map(({ request, result }) => ({
                    id: result.uploadId,
                    clientRequestId: request.clientRequestId,
                    resultImageId: result.image.id,
                })),
            });
        }
        const body = JSON.parse(init.body);
        if (url.pathname === '/images/upload-url') {
            requests.push(body);
            const existing = uploads.get(body.clientRequestId);
            if (existing) {
                if (existing.request.filename !== body.filename) {
                    return Response.json({ code: 'upload_request_conflict' }, { status: 409 });
                }
                assert.deepEqual(body, existing.request);
                return Response.json(existing.result);
            }
            const image = { id: `photo-${uploads.size}`, filename: body.filename, altText: null };
            const result = { outcome: 'consumed', uploadId: `upload-${uploads.size}`, image };
            uploads.set(body.clientRequestId, { request: body, result });
            remote.images.push(image);
            return Response.json(result);
        }
        assert.equal(url.pathname, '/albums/draft/finalize-import');
        published.push(body);
        return Response.json({ id: 'draft', status: 'published', coverImageId: body.coverImageId });
    }
    return { ...f, manifest, album, remote, requests, uploads, published, server };
}

test('a filename rejected by the upload API stops the batch before any tag or draft is created', async (t) => {
    const f = await identicalPixelsFixture(t, 'photo #2.jpg');
    const manifest = approvedExecutionManifest(
        f.sourceRoot,
        [f.album],
        [{ tag: { name: 'One', slug: 'one' }, albumSlugs: [] }],
    );
    await f.save(manifest);
    const writes = [];
    const result = await f.run(async (url, init) => {
        if (init.method && init.method !== 'GET') writes.push(url.pathname);
        if (url.pathname === '/tags' && init.method === 'POST') {
            return Response.json({ ...JSON.parse(init.body), id: 'tag-one' });
        }
        return f.server(url, init);
    });
    assert.deepEqual(writes, []);
    assert.equal(result.exitCode, 1);
    assert.equal((await f.journal()).albums.twins.lastError, 'image_filename_invalid');
});

for (const name of ['one.jpg', 'two.jpg']) {
    test(`different EXIF with identical WebP bytes retains both photos and replays a lost upload (${name})`, async (t) => {
        const f = await identicalPixelsFixture(t, name);
        const interrupted = await f.run(async (url, init) => {
            const response = await f.server(url, init);
            if (url.pathname === '/images/upload-url') {
                return new Response('{', {
                    status: 200,
                    headers: { 'Content-Type': 'application/json' },
                });
            }
            return response;
        });
        assert.equal(interrupted.exitCode, 1);
        assert.equal(f.requests.length, 1);
        const result = await f.run(f.server);
        assert.equal(result.exitCode, 0, f.messages.join(' '));
        const [original, replay, second] = f.requests;
        assert.deepEqual(original, replay);
        assert.equal(original.processedSha256, second.processedSha256);
        assert.notEqual(original.clientRequestId, second.clientRequestId);
        assert.equal(f.uploads.size, 2);
        assert.equal(f.published[0].coverImageId, 'photo-1');
        assert.deepEqual(f.published[0].images, [
            { id: 'photo-0', altText: 'Alt 0' },
            { id: 'photo-1', altText: 'Alt 1' },
        ]);
    });
}

async function legacyUploadFixture(t, mode) {
    const f = await identicalPixelsFixture(t, mode === 'conflict' ? 'two.jpg' : 'one.jpg');
    const prepared = await prepareWebp(f.album.images[0]);
    const clientRequestId = deterministicClientRequestId('twins', prepared.processedSha256);
    const request = {
        clientRequestId,
        albumId: 'draft',
        expectedAlbumStatus: 'draft',
        filename: 'one.webp',
        contentType: 'image/webp',
        fileSize: prepared.fileSize,
        processedSha256: prepared.processedSha256,
    };
    const image = { id: 'photo-0', filename: 'one.webp', altText: null };
    f.remote.images.push(image);
    f.uploads.set(clientRequestId, {
        request,
        result: { outcome: 'consumed', uploadId: 'upload-0', image },
    });
    const consumed = { remoteImageId: 'photo-0', uploadId: 'upload-0', outcome: 'consumed' };
    const images = mode === 'lost' ? {} : { 'source-0': consumed };
    if (mode === 'duplicate') images['source-1'] = consumed;
    await writeFile(
        f.journalPath,
        JSON.stringify({
            schemaVersion: 1,
            manifestDigest: f.manifest.approval.digest,
            albums: { twins: { remoteAlbumId: 'draft', outcome: 'failed', images } },
        }),
    );
    return { ...f, clientRequestId };
}

for (const mode of ['lost', 'conflict', 'duplicate']) {
    test(`resumes a legacy WebP request with verified ownership (${mode})`, async (t) => {
        const f = await legacyUploadFixture(t, mode);
        if (mode !== 'lost') await rm(f.album.images[0].sourcePath);
        const result = await f.run(f.server);
        assert.equal(result.exitCode, 0, f.messages.join(' '));
        if (mode === 'lost') assert.equal(f.requests[0].clientRequestId, f.clientRequestId);
        assert.notEqual(f.requests.at(-1).clientRequestId, f.clientRequestId);
        assert.equal(f.uploads.size, 2);
        assert.equal(f.published[0].coverImageId, 'photo-1');
        assert.deepEqual(
            f.published[0].images.map((entry) => entry.id),
            ['photo-0', 'photo-1'],
        );
        if (mode === 'duplicate') {
            const saved = (await f.journal()).albums.twins.images['source-1'];
            assert.equal(saved.legacyDuplicate.uploadId, 'upload-0');
            assert.equal(saved.remoteImageId, 'photo-1');
        }
    });
}

test('a legacy shared upload keeps the last applied caption on its approved source', async (t) => {
    const f = await legacyUploadFixture(t, 'duplicate');
    // The original runner wrote alt text after every receipt, including
    // the second receipt that pointed back to the first image.
    f.remote.images[0].altText = 'Alt 1';
    await rm(f.album.images[1].sourcePath);
    const result = await f.run(f.server);
    assert.equal(result.exitCode, 0, f.messages.join(' '));
    assert.equal(f.requests.length, 1);
    assert.notEqual(f.requests[0].clientRequestId, f.clientRequestId);
    assert.equal(f.published[0].coverImageId, 'photo-0');
    assert.deepEqual(f.published[0].images, [
        { id: 'photo-1', altText: 'Alt 0' },
        { id: 'photo-0', altText: 'Alt 1' },
    ]);
    const saved = (await f.journal()).albums.twins.images;
    assert.equal(saved['source-0'].legacyDuplicate.remoteImageId, 'photo-0');
    assert.equal(saved['source-1'].remoteImageId, 'photo-0');
});

test('leaves an unverified duplicate checkpoint untouched and never uploads over a foreign image', async (t) => {
    for (const mode of ['lost', 'duplicate']) {
        const f = await legacyUploadFixture(t, mode);
        const original = await f.journal();
        f.uploads.clear();
        const result = await f.run(f.server);
        assert.notEqual(result.exitCode, 0);
        assert.deepEqual(f.requests, []);
        assert.deepEqual((await f.journal()).albums.twins.images, original.albums.twins.images);
    }
});

async function backfillFixture(t) {
    const f = await importFixture(t);
    const album = executionAlbum({ slug: 'current', sourcePath: 'already-uploaded.jpg' });
    const manifest = approvedExecutionManifest(
        f.sourceRoot,
        [album],
        [
            { tag: { name: 'One', slug: 'one' }, albumSlugs: ['old', 'second'] },
            { tag: { name: 'Two', slug: 'two' }, albumSlugs: ['old'] },
        ],
    );
    await f.save(manifest);
    const before = 'a'.repeat(64);
    const existing = {
        deleteStatus: 'active',
        status: 'published',
        classificationVersion: before,
        tags: [{ tag: { id: 'studio', slug: 'studio' } }],
    };
    const current = {
        ...album,
        ...existing,
        id: 'current',
        categories: [{ id: 'c', source: 'manual' }],
        coverImageId: 'photo',
        images: [{ id: 'photo', altText: album.images[0].altText }],
    };
    await writeFile(
        f.journalPath,
        JSON.stringify({
            schemaVersion: 1,
            manifestDigest: manifest.approval.digest,
            albums: {
                current: {
                    remoteAlbumId: 'current',
                    outcome: 'published',
                    classificationVersion: before,
                    images: { 'image-current': { remoteImageId: 'photo' } },
                },
            },
        }),
    );
    const tags = [{ id: 'studio', name: 'Studio', slug: 'studio' }];
    const targets = {
        old: { ...existing, id: 'old', slug: 'old' },
        second: { ...existing, id: 'second', slug: 'second' },
    };
    const writes = [];
    async function server(url, init) {
        const path = url.pathname;
        if (path === '/categories') return Response.json([{ id: 'c', slug: 'beauty' }]);
        if (path === '/albums/admin/current') return Response.json(current);
        if (path.startsWith('/albums/admin/slug/')) {
            const target = targets[path.split('/').at(-1)];
            return target ? Response.json(target) : Response.json({}, { status: 404 });
        }
        if (path === '/tags' && init.method !== 'POST') return Response.json(tags);
        const body = JSON.parse(init.body);
        if (init.method === 'POST' && path === '/tags') {
            writes.push(body.slug);
            const tag = { ...body, id: body.slug };
            tags.push(tag);
            return Response.json(tag, { status: 201 });
        }
        const target = targets[path.split('/').at(-1)];
        assert.equal(init.method, 'PATCH');
        writes.push(target.id);
        if (body.classificationVersion !== target.classificationVersion) {
            return Response.json({ code: 'album_classification_changed' }, { status: 409 });
        }
        for (const { id, slug } of body.addTags) {
            assert.ok(tags.some((tag) => tag.id === id && tag.slug === slug));
        }
        target.tags = [...target.tags.map((link) => link.tag ?? link), ...body.addTags];
        target.classificationVersion = 'b'.repeat(64);
        return Response.json(target);
    }
    return { ...f, tags, targets, writes, server, current };
}

test('preflight checks every old target and resumed album before creating the first tag', async (t) => {
    for (const invalidate of [
        (f) => {
            delete f.targets.second;
        },
        (f) => {
            f.targets.second.classificationVersion = '';
        },
        (f) => {
            f.targets.second.tags = [{}];
        },
        (f) => {
            f.targets.second.tags = [{ tag: { id: 'different', slug: 'studio' } }];
        },
        (f) => {
            f.tags.push({ id: 'x', slug: 'other', name: 'Two' });
        },
        (f) => {
            f.current.title = 'Edited';
        },
    ]) {
        const f = await backfillFixture(t);
        invalidate(f);
        const result = await f.run(f.server);
        assert.notEqual(result.exitCode, 0);
        assert.deepEqual(f.writes, []);
    }
});

test('after a slow backfill the runner rechecks a published album before claiming success', async (t) => {
    const f = await backfillFixture(t);
    const result = await f.run(async (url, init) => {
        const response = await f.server(url, init);
        if (url.pathname === '/albums/second') f.current.title = 'Changed during backfill';
        return response;
    });
    assert.equal(result.exitCode, 1);
    assert.deepEqual(f.writes, ['one', 'two', 'old', 'second']);
    const saved = await f.journal();
    assert.equal(saved.albums.current.lastError, 'album_import_content_changed');
    assert.deepEqual(saved.tagBackfill, { createdTags: 2, updatedAlbums: 2 });
    assert.equal((await f.run(f.server)).exitCode, 1);
    assert.equal(f.writes.length, 4);
});

test('backfill checkpoints each write and reconciles a lost response without replaying it', async (t) => {
    const f = await backfillFixture(t);
    const checkpoints = [];
    const interrupted = await f.run(async (url, init) => {
        if (init.method === 'POST' || init.method === 'PATCH') {
            checkpoints.push((await f.journal()).backfillProgress);
        }
        const response = await f.server(url, init);
        if (url.pathname === '/albums/old') {
            return new Response('{', {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
            });
        }
        return response;
    });
    assert.notEqual(interrupted.exitCode, 0);
    assert.deepEqual(f.writes, ['one', 'two', 'old']);
    assert.ok(checkpoints[0]);
    assert.notDeepEqual(checkpoints[1], checkpoints[0]);
    assert.notDeepEqual(checkpoints[2], checkpoints[1]);
    assert.deepEqual(
        f.targets.old.tags.map((tag) => tag.slug),
        ['studio', 'one', 'two'],
    );
    assert.equal((await f.run(f.server)).exitCode, 0);
    assert.deepEqual(f.writes, ['one', 'two', 'old', 'second']);
    const saved = await f.journal();
    assert.deepEqual(saved.tagBackfill, { createdTags: 2, updatedAlbums: 2 });
    assert.equal(saved.backfillProgress, undefined);
    assert.doesNotMatch(JSON.stringify(saved), /fixture-admin|already-uploaded|\.jpg/);
});

test('backfill retries preserve newer edits and never recreate a completed link', async (t) => {
    for (const changed of ['old', 'second']) {
        const f = await backfillFixture(t);
        const result = await f.run((url, init) =>
            url.pathname === '/albums/second'
                ? Response.json({}, { status: 401 })
                : f.server(url, init),
        );
        assert.notEqual(result.exitCode, 0);
        assert.deepEqual(f.writes, ['one', 'two', 'old']);
        f.targets[changed].classificationVersion = 'c'.repeat(64);
        f.targets[changed].tags = [];
        assert.notEqual((await f.run(f.server)).exitCode, 0);
        assert.deepEqual(f.writes, ['one', 'two', 'old']);
        assert.deepEqual(f.targets[changed].tags, []);
    }
});

test('execute verifies a published journal against the remote album without reading source images', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'ndt-execute-skip-'));
    const sourceRoot = join(directory, 'source');
    const manifestPath = join(directory, 'manifest.json');
    const journalPath = `${sourceRoot}.album-import-journal.json`;
    const messages = [];
    let verified = 0;
    try {
        const manifest = approvedExecutionManifest(sourceRoot, [
            executionAlbum({
                slug: 'already-published',
                sourcePath: join(directory, 'missing-source.jpg'),
            }),
        ]);
        await writeFile(manifestPath, JSON.stringify(manifest));
        await writeFile(
            journalPath,
            JSON.stringify({
                schemaVersion: 1,
                manifestDigest: manifest.approval.digest,
                albums: {
                    'already-published': {
                        outcome: 'published',
                        remoteAlbumId: 'album-1',
                        lastError: 'stale error',
                        images: { 'image-already-published': { remoteImageId: 'verified-photo' } },
                    },
                },
                tagBackfill: null,
            }),
        );
        const result = await runCli(
            ['execute', '--manifest', manifestPath, '--execute-production'],
            {
                env: { NDT_ADMIN_ACCESS_TOKEN: 'test-token' },
                stdout: (message) => messages.push(message),
                stderr: (message) => messages.push(message),
                fetchImpl: async (url) => {
                    if (url.pathname === '/albums/admin/album-1') {
                        verified += 1;
                        const approved = manifest.albums[0];
                        return Response.json({
                            ...approved, id: 'album-1', deleteStatus: 'active', status: 'published',
                            classificationVersion: 'a'.repeat(64), coverImageId: 'verified-photo',
                            tags: [{ slug: 'studio' }], categories: [{ id: 'category-1', source: 'manual' }],
                            images: [{ id: 'verified-photo', altText: approved.images[0].altText }],
                        });
                    }
                    assert.match(String(url), /\/categories$/);
                    return new Response(JSON.stringify([{ id: 'category-1', slug: 'beauty' }]), {
                        status: 200,
                        headers: { 'content-type': 'application/json' },
                    });
                },
            },
        );

        assert.equal(result.exitCode, 0);
        assert.equal(verified, 1);
        assert.match(messages.join('\n'), /skipped already-published \(already published\)/);
        assert.doesNotMatch(messages.join('\n'), /published already-published/);
        const journal = JSON.parse(await readFile(journalPath, 'utf8'));
        assert.equal('lastError' in journal.albums['already-published'], false);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('execute preserves the original checkpoint across a 409, a retry and invalid server data', async (t) => {
    const directory = await mkdtemp(join(tmpdir(), 'ndt-execute-conflict-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const sourceRoot = join(directory, 'source');
    const manifestPath = join(directory, 'manifest.json');
    const journalPath = `${sourceRoot}.album-import-journal.json`;
    const album = executionAlbum({ slug: 'first-light', sourcePath: join(directory, 'missing.jpg') });
    const manifest = approvedExecutionManifest(sourceRoot, [album]);
    const original = {
        remoteAlbumId: 'draft',
        classificationVersion: 'a'.repeat(64),
        images: {
            [album.images[0].id]: { remoteImageId: 'photo', uploadId: 'upload', outcome: 'consumed' },
        },
    };
    await writeFile(manifestPath, JSON.stringify(manifest));
    await writeFile(journalPath, JSON.stringify({
        schemaVersion: 1,
        manifestDigest: manifest.approval.digest,
        albums: { [album.slug]: original },
    }));

    const messages = [];
    const attempts = [];
    const run = async (mode) => {
        const result = await runCli(['execute', '--manifest', manifestPath, '--execute-production'], {
            env: { NDT_ADMIN_ACCESS_TOKEN: 'fixture-admin' },
            stdout: (line) => messages.push(line),
            stderr: (line) => messages.push(line),
            fetchImpl: async (url, init) => {
                if (url.pathname === '/categories') {
                    return Response.json([{ id: 'category', slug: 'beauty' }]);
                }
                if (url.pathname === '/albums/admin/draft') {
                    if (mode === 'invalid-json') {
                        return new Response('private-fixture', {
                            status: 409, headers: { 'content-type': 'application/json' },
                        });
                    }
                    return Response.json({
                        ...album,
                        id: 'draft',
                        deleteStatus: 'active',
                        status: 'draft',
                        classificationVersion: mode === 'retry' ? 'b'.repeat(64) : original.classificationVersion,
                        tags: [{ slug: 'studio' }],
                        categories: [{ id: 'category', source: 'manual' }],
                        images: [{ id: 'photo', altText: null }],
                    });
                }
                attempts.push([init.method, url.pathname, JSON.parse(init.body)]);
                return Response.json({
                    code: 'album_classification_changed',
                    message: 'private-fixture',
                    classificationVersion: 'b'.repeat(64),
                }, { status: 409 });
            },
        });
        assert.equal(result.exitCode, 1);
        const journal = JSON.parse(await readFile(journalPath, 'utf8'));
        const { lastError, outcome, ...saved } = journal.albums[album.slug];
        assert.deepEqual(saved, original);
        assert.equal(outcome, 'failed');
        assert.doesNotMatch(JSON.stringify([journal, messages]), /private-fixture|fixture-admin/);
        return lastError;
    };

    assert.match(await run('conflict'), /HTTP 409 album_classification_changed/);
    assert.match(await run('retry'), /album_classification_changed/);
    assert.match(await run('invalid-json'), /HTTP 409/);
    assert.equal(attempts.length, 1);
    const [method, path, approval] = attempts[0];
    assert.equal(method, 'PATCH');
    assert.equal(path, '/albums/draft/finalize-import');
    assert.equal(approval.classificationVersion, original.classificationVersion);
    assert.deepEqual(approval.images, [{ id: 'photo', altText: album.images[0].altText }]);
});

test('execute stops before the next album after an authentication failure', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'ndt-execute-auth-'));
    const sourceRoot = join(directory, 'source');
    const manifestPath = join(directory, 'manifest.json');
    const sourcePath = join(directory, 'one.png');
    let createCalls = 0;
    try {
        await writeFile(
            sourcePath,
            Buffer.from(
                'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
                'base64',
            ),
        );
        const albums = [
            executionAlbum({ slug: 'first-album', sourcePath }),
            executionAlbum({ slug: 'second-album', sourcePath }),
        ];
        const sourceSha256 = createHash('sha256').update(await readFile(sourcePath)).digest('hex');
        for (const album of albums) album.images[0].sourceSha256 = sourceSha256;
        const manifest = approvedExecutionManifest(sourceRoot, albums);
        await writeFile(manifestPath, JSON.stringify(manifest));
        const result = await runCli(
            ['execute', '--manifest', manifestPath, '--execute-production'],
            {
                env: { NDT_ADMIN_ACCESS_TOKEN: 'expired-token' },
                stdout: () => {},
                stderr: () => {},
                fetchImpl: async (url, init = {}) => {
                    const value = String(url);
                    if (value.endsWith('/tags')) {
                        return Response.json([{ id: 'studio', name: 'Studio', slug: 'studio' }]);
                    }
                    if (value.endsWith('/categories')) {
                        return new Response(
                            JSON.stringify([{ id: 'category-1', slug: 'beauty' }]),
                            {
                                status: 200,
                                headers: { 'content-type': 'application/json' },
                            },
                        );
                    }
                    if (value.includes('/albums/admin/slug/')) {
                        return new Response(JSON.stringify({ error: 'not found' }), {
                            status: 404,
                            headers: { 'content-type': 'application/json' },
                        });
                    }
                    if (value.endsWith('/albums') && init.method === 'POST') {
                        createCalls += 1;
                        return new Response(JSON.stringify({ error: 'unauthorized' }), {
                            status: 401,
                            headers: { 'content-type': 'application/json' },
                        });
                    }
                    assert.fail(`unexpected production request: ${value}`);
                },
            },
        );

        assert.equal(result.exitCode, 1);
        assert.equal(createCalls, 1);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('enrich visually regroups unassigned images before replacing provisional titles', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'ndt-enrich-regroup-'));
    const manifestPath = join(directory, 'manifest.json');
    const thumbnailOne = join(directory, 'one.webp');
    const thumbnailTwo = join(directory, 'two.webp');
    try {
        await writeFile(thumbnailOne, Buffer.from('thumbnail-one'));
        await writeFile(thumbnailTwo, Buffer.from('thumbnail-two'));
        await writeFile(
            manifestPath,
            JSON.stringify({
                schemaVersion: 1,
                productionOrigin: 'https://api.ndtstudio.site',
                sourceRoot: directory,
                albums: [],
                unassignedImages: [
                    {
                        id: 'image-1',
                        relativePath: 'one.jpg',
                        normalizedFilename: 'one.jpg',
                        thumbnailPath: thumbnailOne,
                        capturedAt: null,
                        altText: '',
                        reviewReasons: ['missing_exif_date'],
                    },
                    {
                        id: 'image-2',
                        relativePath: 'two.jpg',
                        normalizedFilename: 'two.jpg',
                        thumbnailPath: thumbnailTwo,
                        capturedAt: null,
                        altText: '',
                        reviewReasons: ['missing_exif_date'],
                    },
                ],
                skippedFiles: [],
                tagBackfill: [],
            }),
        );
        const fetchImpl = async (url) => {
            const value = String(url);
            const payload = value.endsWith('/categories')
                ? [{ slug: 'nu' }]
                : value.includes('/albums?')
                  ? { data: [] }
                  : [{ slug: 'studio' }];
            return new Response(JSON.stringify(payload), {
                status: 200,
                headers: { 'content-type': 'application/json' },
            });
        };
        const result = await runCli(['enrich', '--manifest', manifestPath], {
            fetchImpl,
            aiCluster: async ({ images }) => ({
                groups: [{ label: 'flowers', imageIds: images.map((image) => image.id) }],
                uncertainImageIds: [],
            }),
            aiAnalyze: async ({ album }) => ({
                title: 'Flower Light',
                categorySlugs: ['nu'],
                tagSlugs: ['studio'],
                proposedTags: [],
                metaTitle: 'Flower Light | NDTStudio',
                metaDescription:
                    'Bộ ảnh chân dung Flower Light với sắc hoa nhẹ nhàng tại NDTStudio.',
                coverFileId: 'image-1',
                imageAltTexts: Object.fromEntries(
                    album.images.map((image) => [image.id, `Alt ${image.id}`]),
                ),
                needsReview: [],
            }),
        });
        const enriched = JSON.parse(await readFile(manifestPath, 'utf8'));

        assert.equal(result.exitCode, 0);
        assert.equal(enriched.unassignedImages.length, 0);
        assert.equal(enriched.albums.length, 1);
        assert.equal(enriched.albums[0].title, 'Flower Light');
        assert.deepEqual(
            enriched.albums[0].images.map((image) => image.id),
            ['image-1', 'image-2'],
        );
        assert.deepEqual(enriched.albums[0].needsReview, ['missing_exif_date']);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('writes a missing-EXIF report without network access or manifest mutation', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'ndt-missing-exif-report-'));
    const manifestPath = join(directory, 'manifest.json');
    const outputPath = join(directory, 'review', 'missing-exif.md');
    const messages = [];
    try {
        await writeFile(
            manifestPath,
            JSON.stringify({
                schemaVersion: 1,
                productionOrigin: 'https://api.ndtstudio.site',
                sourceRoot: directory,
                albums: [
                    {
                        title: 'Xích Hoa',
                        slug: 'xich-hoa',
                        shootDate: null,
                        needsReview: ['missing_exif_date'],
                        coverFile: 'one.jpg',
                        images: [
                            { relativePath: 'one.jpg', capturedAt: null },
                            { relativePath: 'two.jpg', capturedAt: null },
                        ],
                    },
                ],
            }),
        );
        const before = await readFile(manifestPath, 'utf8');
        const result = await runCli(
            ['report-missing-exif', '--manifest', manifestPath, '--output', outputPath],
            {
                stdout: (message) => messages.push(message),
                fetchImpl: async () => assert.fail('report must not call network'),
            },
        );

        assert.equal(result.exitCode, 0);
        assert.equal(await readFile(manifestPath, 'utf8'), before);
        assert.match(await readFile(outputPath, 'utf8'), /Xích Hoa/);
        assert.match(messages.join('\n'), /"albums":1/);
        assert.match(messages.join('\n'), /"images":2/);
        assert.match(messages.join('\n'), /missing-exif\.md/);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('repair clears reported tag proposals without any production write request', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'ndt-repair-cli-'));
    const manifestPath = join(directory, 'manifest.json');
    const messages = [];
    try {
        await writeFile(
            manifestPath,
            JSON.stringify({
                schemaVersion: 1,
                productionOrigin: 'https://api.ndtstudio.site',
                sourceRoot: directory,
                albums: [
                    {
                        title: 'Xích Hoa',
                        slug: 'xich-hoa',
                        shootDate: '2026-08-01',
                        categorySlugs: ['beauty'],
                        tagSlugs: ['studio'],
                        metaTitle: 'Xích Hoa | NDTStudio',
                        metaDescription:
                            'Khám phá bộ ảnh Xích Hoa với ánh sáng nghệ thuật và phong cách thanh lịch tại NDTStudio.',
                        coverFile: 'one.jpg',
                        images: [
                            {
                                id: 'image-1',
                                relativePath: 'one.jpg',
                                sourcePath: join(directory, 'one.jpg'),
                                sourceSha256: 'a'.repeat(64),
                                thumbnailPath: join(directory, 'one.webp'),
                                capturedAt: '2026-08-01T00:00:00.000Z',
                                altText: 'Chân dung nghệ thuật tại NDTStudio.',
                            },
                        ],
                        needsReview: ['proposed_tag:hoa-sen'],
                    },
                ],
                unassignedImages: [],
                skippedFiles: [],
                tagBackfill: [{ tag: { name: 'Hoa Sen', slug: 'hoa-sen' }, albumSlugs: [] }],
            }),
        );
        await writeFile(join(directory, 'one.webp'), Buffer.from('thumbnail'));
        const fetchImpl = async (url, init = {}) => {
            assert.equal(init.method ?? 'GET', 'GET');
            const value = String(url);
            assert.match(value, /^https:\/\/api\.ndtstudio\.site\/(?:categories|tags|albums\?)/);
            const payload = value.endsWith('/categories')
                ? [{ name: 'Beauty', slug: 'beauty' }]
                : value.endsWith('/tags')
                  ? [{ name: 'Studio', slug: 'studio' }]
                  : { data: [] };
            return new Response(JSON.stringify(payload), {
                status: 200,
                headers: { 'content-type': 'application/json' },
            });
        };
        const result = await runCli(['repair', '--manifest', manifestPath], {
            fetchImpl,
            stdout: (message) => messages.push(message),
            repairAltBatch: async () => assert.fail('no alt repair expected'),
            repairMetadata: async () => assert.fail('no metadata repair expected'),
        });

        assert.equal(result.exitCode, 0);
        assert.equal(result.valid, true);
        assert.match(messages.join('\n'), /"discardedProposedTags":1/);
        const repaired = JSON.parse(await readFile(manifestPath, 'utf8'));
        assert.deepEqual(repaired.albums[0].tagSlugs, ['studio']);
        assert.deepEqual(repaired.tagBackfill, []);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});
