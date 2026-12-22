import type { Image, Prisma } from '@prisma/client';

/** Used both for reading an album and counting its links in public feeds. */
export const publicAlbum = {
  status: 'published',
  deleteStatus: 'active',
} as const;

export const albumRelations = {
  tags: { select: { albumId: true, tagId: true, tag: true } },
  categories: {
    select: {
      categoryId: true,
      source: true,
      depth: true,
      createdAt: true,
      category: true,
    },
    orderBy: { depth: 'asc' },
  },
  coverImage: true,
} satisfies Prisma.AlbumInclude;

export const publicAlbumListInclude = {
  ...albumRelations,
  _count: { select: { images: { where: { uploadStatus: 'completed' } } } },
} satisfies Prisma.AlbumInclude;

export type PublicAlbumRow = Prisma.AlbumGetPayload<{
  include: typeof publicAlbumListInclude;
}>;

export function presentAlbumCategories(
  links: PublicAlbumRow['categories'] = [],
) {
  const categories = links
    .filter(({ category }) => Boolean(category))
    .map(({ category, depth, source }) => ({
      id: category.id,
      name: category.name,
      slug: category.slug,
      depth: depth ?? 0,
      source: source === 'parent' ? 'parent' : 'manual',
    }))
    .sort((a, b) => a.depth - b.depth || a.name.localeCompare(b.name));
  // The first category chosen stays the main one when more are added later.
  const [first] = links
    .filter(({ category, source }) => category && source !== 'parent')
    .sort(
      (a, b) =>
        +a.createdAt - +b.createdAt ||
        a.category.name.localeCompare(b.category.name),
    );
  const primaryCategory =
    categories.find(({ id }) => id === first?.category.id) ??
    categories[0] ??
    null;
  return { categories, primaryCategory, category: primaryCategory };
}

// The cover FK only guarantees the image exists. Old rows can point at a
// pending image or one that has since been moved to a different album.
export function isAlbumCover<T extends Pick<Image, 'albumId' | 'uploadStatus'>>(
  albumId: string,
  image: T | null | undefined,
): image is T {
  return image?.albumId === albumId && image.uploadStatus === 'completed';
}
