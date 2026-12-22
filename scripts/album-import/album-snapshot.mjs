import { resolveCoverImage } from './manifest.mjs';

export function albumTagSlugs(album) {
    return [
        ...new Set(
            (album.tags ?? [])
                .map((entry) => entry?.tag?.slug ?? entry?.slug)
                .filter((slug) => typeof slug === 'string' && slug.trim())
                .map((slug) => slug.trim()),
        ),
    ];
}

export function remoteCoverId(album, journalAlbum) {
    const source = resolveCoverImage(album);
    return source ? journalAlbum.images[source.id]?.remoteImageId : null;
}

export function sameLabels(expected, actual) {
    const labels = new Set(actual);
    return (
        Array.isArray(expected) &&
        expected.length === actual.length &&
        labels.size === actual.length &&
        expected.every((label) => labels.delete(label))
    );
}

function matchesApprovedLabels(album, remote) {
    if (!Array.isArray(remote.tags) || !Array.isArray(remote.categories)) return false;
    const tags = albumTagSlugs(remote);
    if (tags.length !== remote.tags.length || !sameLabels(album.tagSlugs, tags)) return false;
    const direct = [];
    for (const category of remote.categories) {
        if (typeof category?.id !== 'string' || !category.id.trim()) return false;
        if (category.source === 'parent') continue;
        if (category.source !== 'manual') return false;
        direct.push(category.id);
    }
    return sameLabels(album.categoryIds, direct);
}

export function validVersion(version) {
    return typeof version === 'string' && /^[a-f0-9]{64}$/.test(version);
}

export function approvedMetadata(album) {
    return {
        title: album.title,
        slug: album.slug,
        shootDate: album.shootDate,
        categoryIds: album.categoryIds,
        tagSlugs: album.tagSlugs,
        metaTitle: album.metaTitle,
        metaDescription: album.metaDescription,
    };
}

export function verifyResume(album, journal, remote, replay, blanks) {
    const version = remote.classificationVersion;
    if (
        remote.id !== journal.remoteAlbumId ||
        !validVersion(version) ||
        (journal.classificationVersion !== undefined &&
            journal.classificationVersion !== version) ||
        !matchesApprovedLabels(album, remote)
    ) {
        throw new Error(`album_classification_changed:${album.slug}`);
    }
    const published = remote.status === 'published';
    if (
        remote.deleteStatus !== 'active' ||
        (!published &&
            (remote.status !== 'draft' || journal.outcome === 'published' || journal.wasPublished))
    ) {
        throw new Error(`album_import_inactive:${album.slug}`);
    }
    if (!Array.isArray(remote.images))
        throw new Error(`album_image_membership_mismatch:${album.slug}`);
    const current = new Map(remote.images.map((image) => [image.id, image]));
    const known = new Set();
    // Key by source ID so the guard also covers uploads that have no remote
    // ID yet. During recovery a missing entry means the caption must match.
    const repairs = blanks?.size ? new Map() : undefined;
    for (const image of album.images) {
        const id =
            journal.images?.[image.id]?.remoteImageId ??
            (replay?.sourceId === image.id ? replay.id : undefined);
        if (!id && !published) {
            repairs?.set(image.id, null);
            continue;
        }
        if (!id || !current.has(id) || known.has(id)) {
            throw new Error(`album_image_membership_mismatch:${album.slug}`);
        }
        known.add(id);
        const { altText } = current.get(id);
        if (altText === image.altText) continue;
        const unfinished = !published && altText === null;
        const approvedBlank = blanks?.has(image.id) && blanks.get(image.id) === altText;
        if (!unfinished && !approvedBlank) {
            throw new Error(`album_import_content_changed:${album.slug}`);
        }
        repairs?.set(image.id, altText);
    }
    if (current.size !== remote.images.length || current.size !== known.size) {
        throw new Error(`album_image_membership_mismatch:${album.slug}`);
    }
    const cover = remoteCoverId(album, journal);
    if (
        remote.title !== album.title ||
        remote.slug !== album.slug ||
        remote.shootDate?.slice(0, 10) !== album.shootDate ||
        (remote.metaTitle ?? null) !== (album.metaTitle?.trim() || null) ||
        (remote.metaDescription ?? null) !== (album.metaDescription?.trim() || null) ||
        remote.description ||
        (journal.coverImageId !== undefined && journal.coverImageId !== cover) ||
        ((published || remote.coverImageId) && (!cover || remote.coverImageId !== cover))
    ) {
        throw new Error(`album_import_content_changed:${album.slug}`);
    }
    return { published, repairs };
}
