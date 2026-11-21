import type { PrismaClient } from '@prisma/client';
import type { PublicLocale } from '@ndt/types';
import { translationFields } from './translation-fields';

type WithId = { id: string };
type WithSlug = { slug: string };
type CategoryNode = WithId & { children?: CategoryNode[]; parent?: WithId };
type TagItem = WithSlug | { tag: WithSlug };
type AlbumContent = WithId & {
  categories?: WithId[];
  category?: WithId;
  primaryCategory?: WithId;
  tags?: TagItem[];
  coverImage?: WithId;
  images?: WithId[];
};
type TranslatedFields = Readonly<Record<string, string | null>>;

function applyFields<T extends object>(source: T, translation: TranslatedFields | undefined, fields: readonly string[]): T {
  if (!translation) return source;
  const result = { ...source };
  for (const field of fields) {
    const value = translation[field]?.trim();
    if (value && Object.prototype.hasOwnProperty.call(source, field)) {
      Object.assign(result, { [field]: value });
    }
  }
  return result;
}

function idList(records: WithId[]) {
  return [...new Set(records.map(record => record.id))];
}

async function categoryTranslations(prisma: PrismaClient, locale: PublicLocale, categories: WithId[]) {
  if (!categories.length) return new Map();
  const rows = await prisma.categoryTranslation.findMany({
    where: { categoryId: { in: idList(categories) }, locale },
  });
  return new Map(rows.map(row => [row.categoryId, row]));
}

async function imageTranslations(prisma: PrismaClient, locale: PublicLocale, images: WithId[]) {
  if (!images.length) return new Map();
  const rows = await prisma.imageTranslation.findMany({
    where: { imageId: { in: idList(images) }, locale },
  });
  return new Map(rows.map(row => [row.imageId, row]));
}

export async function localizePublicCategories<T extends CategoryNode>(prisma: PrismaClient, locale: PublicLocale, roots: T[]): Promise<T[]> {
  if (locale === 'vi' || !roots.length) return roots;
  const entries: WithId[] = [];

  function visit(node: CategoryNode) {
    entries.push(node);
    if (node.parent) entries.push(node.parent);
    node.children?.forEach(visit);
  }
  roots.forEach(visit);
  const rows = await categoryTranslations(prisma, locale, entries);

  function localize<U extends CategoryNode>(node: U): U {
    return {
      ...applyFields(node, rows.get(node.id), translationFields.categories),
      ...(node.parent && { parent: applyFields(node.parent, rows.get(node.parent.id), translationFields.categories) }),
      ...(node.children && { children: node.children.map(localize) }),
    };
  }
  return roots.map(localize);
}

async function tagTranslations(prisma: PrismaClient, locale: PublicLocale, tags: WithSlug[]) {
  if (!tags.length) return new Map();
  const rows = await prisma.tagTranslation.findMany({
    where: { tag: { slug: { in: [...new Set(tags.map(tag => tag.slug))] } }, locale },
    include: { tag: { select: { slug: true } } },
  });
  return new Map(rows.map(row => [row.tag.slug, { name: row.name, description: row.description }]));
}

export async function localizePublicTags<T extends WithSlug>(prisma: PrismaClient, locale: PublicLocale, tags: T[]): Promise<T[]> {
  if (locale === 'vi' || !tags.length) return tags;
  const rows = await tagTranslations(prisma, locale, tags);
  return tags.map(tag => applyFields(tag, rows.get(tag.slug), translationFields.tags));
}

export async function localizePublicImages<T extends WithId>(prisma: PrismaClient, locale: PublicLocale, images: T[]): Promise<T[]> {
  if (locale === 'vi' || !images.length) return images;
  const rows = await imageTranslations(prisma, locale, images);
  return images.map(image => applyFields(image, rows.get(image.id), translationFields.images));
}

function tagsOf(album: AlbumContent) {
  return album.tags?.map(item => 'tag' in item ? item.tag : item) ?? [];
}

export async function localizePublicAlbums<T extends AlbumContent>(prisma: PrismaClient, locale: PublicLocale, albums: T[]): Promise<T[]> {
  if (locale === 'vi' || !albums.length) return albums;
  const [translatedAlbums, categories, tags, images] = await Promise.all([
    prisma.albumTranslation.findMany({ where: { albumId: { in: idList(albums) }, locale } }),
    categoryTranslations(prisma, locale, albums.flatMap(album => [
      ...(album.categories ?? []),
      ...(album.primaryCategory ? [album.primaryCategory] : []),
      ...(album.category ? [album.category] : []),
    ])),
    tagTranslations(prisma, locale, albums.flatMap(tagsOf)),
    imageTranslations(prisma, locale, albums.flatMap(album => [
      ...(album.coverImage ? [album.coverImage] : []),
      ...(album.images ?? []),
    ])),
  ]);

  const byAlbumId = new Map(translatedAlbums.map(row => [row.albumId, row]));
  const localizeCategory = <U extends WithId>(category: U) =>
    applyFields(category, categories.get(category.id), translationFields.categories);
  const localizeTag = <U extends WithSlug>(tag: U) =>
    applyFields(tag, tags.get(tag.slug), translationFields.tags);
  const localizeImage = <U extends WithId>(image: U) =>
    applyFields(image, images.get(image.id), translationFields.images);

  return albums.map(album => ({
    ...applyFields(album, byAlbumId.get(album.id), translationFields.albums),
    ...(album.categories && { categories: album.categories.map(localizeCategory) }),
    ...(album.primaryCategory && { primaryCategory: localizeCategory(album.primaryCategory) }),
    ...(album.category && { category: localizeCategory(album.category) }),
    ...(album.tags && { tags: album.tags.map(item => 'tag' in item ? { ...item, tag: localizeTag(item.tag) } : localizeTag(item)) }),
    ...(album.coverImage && { coverImage: localizeImage(album.coverImage) }),
    ...(album.images && { images: album.images.map(localizeImage) }),
  }));
}
