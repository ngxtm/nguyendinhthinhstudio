import { BadRequestException } from '@nestjs/common';
import type { Prisma, PrismaClient } from '@prisma/client';
import type { PublicLocale } from '@ndt/types';
import {
  localizePublicCategories,
  localizePublicTags,
} from '../content-translations/public-content';
import { normalizeCollectionSearch } from '../site-settings/homepage-collection.service';
import type { QueryGalleryFiltersDto } from './dto/query-gallery-filters.dto';
import { publicAlbum } from './public-album';

const MAX_TAGS = 5;
const MAX_SEARCH_LENGTH = 100;

/** Reads "a,b" as two tags. An album must have all of them. */
export function parseTagSlugs(tag = '') {
  return [
    ...new Set(
      tag
        .split(',')
        .map((slug) => slug.trim())
        .filter(Boolean),
    ),
  ];
}

export function assertPublicFilters({ tag, search }: QueryGalleryFiltersDto) {
  if (parseTagSlugs(tag).length > MAX_TAGS) {
    throw new BadRequestException(`Choose at most ${MAX_TAGS} tags`);
  }
  if (search && search.trim().length > MAX_SEARCH_LENGTH) {
    throw new BadRequestException(
      `Search must be at most ${MAX_SEARCH_LENGTH} characters`,
    );
  }
}

// "Hồng-Cute" and "hong cute" become the same words.
function words(value: string) {
  return normalizeCollectionSearch(value)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Matches from the start of a word, so "hong" does not find "phong". */
export function matchesSearch(
  search: string,
  values: (string | null | undefined)[],
) {
  const term = words(search);
  // Chinese has no spaces between words.
  const needle = /\p{Script=Han}/u.test(term) ? term : ' ' + term;
  return values.some((value) => value && (' ' + words(value)).includes(needle));
}

/** Compares without accents, which the database cannot do on its own. */
export async function publicSearchFilter(
  prisma: PrismaClient,
  search = '',
  locale: PublicLocale = 'vi',
): Promise<Prisma.AlbumWhereInput[]> {
  if (!words(search)) return [];
  const label = {
    id: true,
    name: true,
    slug: true,
    translations: { where: { locale }, select: { name: true } },
  } as const;
  const [albums, tags, categories] = await Promise.all([
    prisma.album.findMany({
      where: publicAlbum,
      select: { id: true, title: true, slug: true },
    }),
    prisma.tag.findMany({ select: label }),
    prisma.category.findMany({ select: label }),
  ]);
  const labelIds = (labels: typeof tags) =>
    labels
      .filter(({ name, slug, translations }) =>
        matchesSearch(search, [name, slug, translations[0]?.name]),
      )
      .map(({ id }) => id);
  return [
    {
      OR: [
        {
          id: {
            in: albums
              .filter(({ title, slug }) => matchesSearch(search, [title, slug]))
              .map(({ id }) => id),
          },
        },
        { tags: { some: { tagId: { in: labelIds(tags) } } } },
        {
          categories: { some: { categoryId: { in: labelIds(categories) } } },
        },
      ],
    },
  ];
}

/** How many albums each choice would leave, given the other choices. */
export async function readGalleryFilters(
  prisma: PrismaClient,
  { category = '', tag, search, locale = 'vi' }: QueryGalleryFiltersDto,
) {
  const tagSlugs = parseTagSlugs(tag);
  const published = { albums: { some: { album: publicAlbum } } };
  const [albums, publishedTotal, categories, tags] = await Promise.all([
    publicSearchFilter(prisma, search, locale).then((filter) =>
      prisma.album.findMany({
        where: { AND: [publicAlbum, ...filter] },
        select: {
          tags: { select: { tagId: true } },
          categories: { select: { categoryId: true } },
        },
      }),
    ),
    prisma.album.count({ where: publicAlbum }),
    prisma.category.findMany({
      where: {
        OR: [
          { showInNavigation: true, ...published },
          // A link may point at a category that is not in the menu.
          { id: category },
          { slug: category },
        ],
      },
      select: { id: true, name: true, slug: true },
      orderBy: [{ navigationOrder: 'asc' }, { name: 'asc' }],
    }),
    prisma.tag.findMany({
      where: { OR: [published, { slug: { in: tagSlugs } }] },
      select: {
        id: true,
        name: true,
        slug: true,
        _count: { select: { albums: { where: { album: publicAlbum } } } },
      },
    }),
  ]);

  const categoryId = categories.find(
    ({ id, slug }) => id === category || slug === category,
  )?.id;
  const tagIds = tagSlugs.map(
    (slug) => tags.find((item) => item.slug === slug)?.id,
  );
  const withTags = albums.filter((album) =>
    tagIds.every((id) => album.tags.some(({ tagId }) => tagId === id)),
  );
  const matching = category
    ? withTags.filter((album) =>
        album.categories.some((link) => link.categoryId === categoryId),
      )
    : withTags;

  // A tag on nearly every album hardly narrows anything down, so show it last.
  const common = (count: number) => Number(count >= publishedTotal * 0.8);
  tags.sort(
    (a, b) =>
      common(a._count.albums) - common(b._count.albums) ||
      b._count.albums - a._count.albums ||
      a.name.localeCompare(b.name, 'vi'),
  );

  const [localCategories, localTags] = await Promise.all([
    localizePublicCategories(prisma, locale, categories),
    localizePublicTags(
      prisma,
      locale,
      tags.map(({ id, name, slug }) => ({ id, name, slug })),
    ),
  ]);
  return {
    total: matching.length,
    categories: localCategories.map((item) => ({
      ...item,
      count: withTags.filter((album) =>
        album.categories.some((link) => link.categoryId === item.id),
      ).length,
    })),
    tags: localTags.map((item) => ({
      ...item,
      count: matching.filter((album) =>
        album.tags.some(({ tagId }) => tagId === item.id),
      ).length,
    })),
  };
}
