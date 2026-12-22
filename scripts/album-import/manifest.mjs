import { createHash } from 'node:crypto';
import { isAlbumDate } from '@ndt/types/album-input.cjs';

import { MANIFEST_SCHEMA_VERSION, PRODUCTION_ORIGIN } from './constants.mjs';

export function slugify(value) {
    return value
        .normalize('NFD')
        .toLowerCase()
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .replace(/-+/g, '-');
}

export function splitAlbumParts({ title, images }) {
    if (!title?.trim()) throw new TypeError('title is required');
    if (!Array.isArray(images) || images.length === 0) throw new TypeError('images are required');
    const normalizedTitle = title.trim();
    return [
        {
            title: normalizedTitle,
            slug: slugify(normalizedTitle),
            partNumber: 1,
            partCount: 1,
            images,
        },
    ];
}

function canonicalize(value, key) {
    if (key === 'approval' || key === 'execution' || key === 'journal') return undefined;
    if (Array.isArray(value))
        return value.map((item) => canonicalize(item)).filter((item) => item !== undefined);
    if (value && typeof value === 'object') {
        return Object.fromEntries(
            Object.keys(value)
                .sort()
                .map((childKey) => [childKey, canonicalize(value[childKey], childKey)])
                .filter(([, childValue]) => childValue !== undefined),
        );
    }
    return value;
}

export function computeApprovalDigest(manifest) {
    const canonical = JSON.stringify(canonicalize(manifest));
    return createHash('sha256').update(canonical).digest('hex');
}

export function approveManifest(manifest, approvedAt = new Date().toISOString()) {
    const withoutApproval = structuredClone(manifest);
    delete withoutApproval.approval;
    return {
        ...withoutApproval,
        approval: {
            approvedAt,
            productionOrigin: PRODUCTION_ORIGIN,
            digest: computeApprovalDigest(withoutApproval),
        },
    };
}

function hasText(value) {
    return typeof value === 'string' && value.trim() !== '';
}

function uniqueSlugs(values) {
    return (
        Array.isArray(values) &&
        values.every((value) => hasText(value) && value.trim() === value) &&
        new Set(values).size === values.length
    );
}

export function validateTagBackfill(entries) {
    if (!Array.isArray(entries)) return ['tagBackfill must be an array'];
    const errors = [];
    const names = new Set();
    const slugs = new Set();
    for (const [index, entry] of entries.entries()) {
        const { name, slug } = entry?.tag ?? {};
        if (!hasText(name) || !hasText(slug) || slug.trim() !== slug) {
            errors.push(`tagBackfill[${index}]: invalid tag name or slug`);
        } else {
            if (names.has(name.trim()) || slugs.has(slug)) {
                errors.push(`tagBackfill[${index}]: duplicate tag name or slug`);
            }
            names.add(name.trim());
            slugs.add(slug);
        }
        if (entry?.albumSlugs !== undefined && !uniqueSlugs(entry.albumSlugs)) {
            errors.push(`tagBackfill[${index}]: albumSlugs must contain unique non-empty slugs`);
        }
    }
    return errors;
}

function normalizedPath(value) {
    return hasText(value) ? value.normalize('NFC').replaceAll('\\', '/') : '';
}

// Approval, upload and resume must resolve the same source, regardless of
// image order or the WebP filename assigned during preparation.
export function resolveCoverImage(album) {
    const cover = normalizedPath(album.coverFile);
    if (!cover || !Array.isArray(album.images) || /^(?:\/|[a-z]:)/i.test(cover)) return null;
    if (cover.split('/').some((part) => !part || part === '.' || part === '..')) return null;
    const pathOf = (image) => normalizedPath(image?.relativePath);
    const exact = album.images.filter((image) => pathOf(image) === cover);
    if (exact.length) return exact.length === 1 ? exact[0] : null;

    const folded = cover.toLowerCase();
    const paths = album.images.filter((image) => pathOf(image).toLowerCase() === folded);
    if (paths.length) return paths.length === 1 ? paths[0] : null;
    if (cover.includes('/')) return null;

    // Older manifests may specify just a basename. Never guess between folders.
    const names = album.images.filter((image) => {
        const name = pathOf(image).split('/').at(-1) || normalizedPath(image?.normalizedFilename);
        return name.toLowerCase() === folded;
    });
    return names.length === 1 ? names[0] : null;
}

export function validateManifest(manifest, { requireApproval = false } = {}) {
    const errors = [];
    const warnings = [];
    if (manifest?.schemaVersion !== MANIFEST_SCHEMA_VERSION) {
        errors.push(`schemaVersion must be ${MANIFEST_SCHEMA_VERSION}`);
    }
    if (manifest?.productionOrigin !== PRODUCTION_ORIGIN) {
        errors.push(`productionOrigin must be ${PRODUCTION_ORIGIN}`);
    }
    if (!hasText(manifest?.sourceRoot)) errors.push('sourceRoot is required');
    if (!Array.isArray(manifest?.albums) || manifest.albums.length === 0) {
        errors.push('at least one album is required');
    }
    if (manifest?.unassignedImages?.length) {
        errors.push(`${manifest.unassignedImages.length} unassigned images require AI grouping`);
    }

    // Check the complete batch before approval and again before any write.
    // Older approval digests may predate the finalize-import contract.
    const slugs = new Set();
    const albums = Array.isArray(manifest?.albums) ? manifest.albums : [];
    for (const [index, album] of albums.entries()) {
        if (!album || typeof album !== 'object') {
            errors.push('invalid album at index ' + index);
            continue;
        }
        const label = album.slug || `album[${index}]`;
        if (!hasText(album.title)) errors.push(`${label}: title is required`);
        if (!hasText(album.slug)) errors.push(`${label}: slug is required`);
        if (slugs.has(album.slug)) errors.push(`duplicate slug: ${album.slug}`);
        slugs.add(album.slug);
        if (!Array.isArray(album.images) || album.images.length < 1) {
            errors.push(`${label}: at least one image is required`);
        }
        if (album.description) errors.push(`${label}: description must remain empty`);
        if (!isAlbumDate(album.shootDate)) {
            errors.push(`${label}: shootDate must be a valid YYYY-MM-DD date`);
        }
        for (const field of ['categorySlugs', 'tagSlugs']) {
            if (album[field] !== undefined && !uniqueSlugs(album[field])) {
                errors.push(`${label}: ${field} must contain unique non-empty slugs`);
            }
        }
        for (const field of ['metaTitle', 'metaDescription']) {
            if (album[field] != null && typeof album[field] !== 'string') {
                errors.push(`${label}: ${field} must be a string`);
            }
        }
        if (!resolveCoverImage(album))
            errors.push(`${label}: coverFile must identify exactly one album image`);
        if (album.needsReview?.length)
            errors.push(`${label}: needs review: ${album.needsReview.join(', ')}`);
        const imageIds = new Set();
        for (const image of Array.isArray(album.images) ? album.images : []) {
            if (!hasText(image?.id) || imageIds.has(image.id)) {
                errors.push(`${label}: a unique image id is required`);
                continue;
            }
            imageIds.add(image.id);
            if (!hasText(image.sourcePath)) errors.push(`${label}: ${image.id} needs sourcePath`);
            if (!/^[a-f0-9]{64}$/.test(image.sourceSha256)) {
                errors.push(`${label}: ${image.id} needs a valid sourceSha256`);
            }
            if (!image.capturedAt)
                errors.push(`${label}: ${image.relativePath} is missing EXIF capture date`);
            if (!hasText(image.altText)) errors.push(`${label}: ${image.id} is missing alt text`);
        }
    }

    if (manifest?.tagBackfill !== undefined) {
        const invalid = validateTagBackfill(manifest.tagBackfill);
        errors.push(...invalid);
        if (!invalid.length) {
            for (const { albumSlugs = [] } of manifest.tagBackfill) {
                for (const slug of albumSlugs) {
                    if (slugs.has(slug))
                        errors.push(`tagBackfill cannot target an imported album: ${slug}`);
                }
            }
        }
    }

    if (requireApproval) {
        const expected = computeApprovalDigest(manifest);
        if (manifest?.approval?.productionOrigin !== PRODUCTION_ORIGIN) {
            errors.push('approval production origin is missing or invalid');
        }
        if (manifest?.approval?.digest !== expected) {
            errors.push('approval digest is missing or stale');
        }
    }
    return { valid: errors.length === 0, errors, warnings };
}
