import { validateTagBackfill } from './manifest.mjs';
import { albumTagSlugs, sameLabels, validVersion } from './album-snapshot.mjs';

function planTags(entries, tags, previous) {
    const bySlug = new Map(tags.map((tag) => [tag.slug, tag]));
    const byName = new Map(tags.map((tag) => [tag.name, tag.slug]));
    const creates = [];
    const progress = [];
    for (const [index, { tag }] of entries.entries()) {
        const name = tag.name.trim();
        const { slug } = tag;
        const existing = bySlug.get(slug);
        const saved = previous?.tags[index];
        if (
            (existing && (existing.name !== name || !existing.id)) ||
            (byName.has(name) && byName.get(name) !== slug) ||
            (previous && saved?.slug !== slug) ||
            (saved?.id && saved.id !== existing?.id)
        ) {
            throw new Error(`tag_backfill_label_changed:${slug}`);
        }
        const state = { slug, id: existing?.id, create: saved?.create ?? !existing };
        progress.push(state);
        if (!existing) creates.push({ tag: { name, slug }, state });
    }
    const ids = new Map(tags.map(({ slug, id }) => [slug, id]));
    return { creates, progress, ids };
}

function groupByAlbum(entries) {
    const groups = new Map();
    for (const { tag, albumSlugs = [] } of entries) {
        for (const slug of albumSlugs) {
            if (!groups.has(slug)) groups.set(slug, []);
            groups.get(slug).push(tag.slug);
        }
    }
    return groups;
}

function matchesTagIds(album, ids) {
    return Array.isArray(album.tags) && album.tags.every((link) => {
        const tag = link?.tag ?? link;
        return typeof tag?.id === 'string' && tag.id.trim() && ids.get(tag.slug) === tag.id;
    });
}

function planAlbum(album, slug, additions, ids, saved) {
    if (!album) throw new Error(`tag_backfill_album_not_found:${slug}`);
    const { id, classificationVersion } = album;
    if (
        !id ||
        album.slug !== slug ||
        album.deleteStatus !== 'active' ||
        !validVersion(classificationVersion) ||
        !Array.isArray(album.tags) ||
        (saved && (saved.slug !== slug || saved.id !== id))
    ) {
        throw new Error(`tag_backfill_album_changed:${slug}`);
    }
    const current = albumTagSlugs(album);
    if (current.length !== album.tags.length || !matchesTagIds(album, ids)) {
        throw new Error(`tag_backfill_album_changed:${slug}`);
    }
    // Combine all approved additions for one album in a single optimistic write.
    const missing = additions.filter((tag) => !current.includes(tag));
    const done = missing.length === 0;
    // The response may be missing after a successful write. Accept a satisfied
    // target, but never reapply it after a subsequent edit.
    if (!done && saved && (saved.done || saved.classificationVersion !== classificationVersion)) {
        throw new Error(`tag_backfill_album_changed:${slug}`);
    }
    const state = { id, slug, classificationVersion, update: saved?.update ?? !done, done };
    return { state, missing, tagSlugs: [...current, ...missing] };
}

export async function planTagBackfill({ api, entries, requiredTagSlugs = [], previous }) {
    const errors = validateTagBackfill(entries);
    if (errors.length) throw new TypeError(errors.join(', '));
    const groups = groupByAlbum(entries);
    if (
        previous &&
        (previous.tags?.length !== entries.length || previous.albums?.length !== groups.size)
    ) {
        throw new Error('tag_backfill_checkpoint_invalid');
    }
    const tags = planTags(entries, await api.getTags(), previous);
    const available = new Set([...tags.ids.keys(), ...tags.creates.map(({ tag }) => tag.slug)]);
    for (const slug of requiredTagSlugs) {
        if (!available.has(slug)) throw new Error(`unknown_album_tag:${slug}`);
    }
    const albums = [];
    const updates = [];
    for (const [slug, additions] of groups) {
        const album = await api.findAdminAlbumBySlug(slug);
        const saved = previous?.albums[albums.length];
        if (previous && !saved) throw new Error('tag_backfill_checkpoint_invalid');
        const job = planAlbum(album, slug, additions, tags.ids, saved);
        albums.push(job.state);
        if (!job.state.done) updates.push(job);
    }
    return { creates: tags.creates, ids: tags.ids, updates, progress: { tags: tags.progress, albums } };
}

export async function applyApprovedTagBackfill({ api, onProgress = async () => {}, ...options }) {
    const { creates, ids, updates, progress } = await planTagBackfill({ api, ...options });
    await onProgress(progress);
    for (const { tag, state } of creates) {
        const receipt = await api.createTag(tag);
        if (!receipt?.id || receipt.name !== tag.name || receipt.slug !== tag.slug) {
            throw new Error('tag_backfill_receipt_invalid');
        }
        state.id = receipt.id;
        ids.set(tag.slug, receipt.id);
        await onProgress(progress);
    }
    for (const { state, missing, tagSlugs } of updates) {
        const receipt = await api.updateAlbum(state.id, {
            addTags: missing.map((slug) => ({ id: ids.get(slug), slug })),
            classificationVersion: state.classificationVersion,
        });
        if (
            receipt?.id !== state.id ||
            !validVersion(receipt.classificationVersion) ||
            !matchesTagIds(receipt, ids) ||
            receipt.tags.length !== tagSlugs.length ||
            !sameLabels(tagSlugs, albumTagSlugs(receipt))
        ) {
            throw new Error('tag_backfill_receipt_invalid');
        }
        state.done = true;
        state.classificationVersion = receipt.classificationVersion;
        await onProgress(progress);
    }
    return {
        createdTags: progress.tags.filter((tag) => tag.create).length,
        updatedAlbums: progress.albums.filter((album) => album.update).length,
    };
}
