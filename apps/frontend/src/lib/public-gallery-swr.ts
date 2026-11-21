import { listAlbums, type Album, type PaginatedResponse } from '@/lib/api/albums'
import { getTagAlbums, type TagAlbumsResponse } from '@/lib/api/tags'
import type { PublicLocale } from '@ndt/types'

export type GalleryPage = PaginatedResponse<Album>
export type GalleryPageKey = readonly ['gallery-albums', string, number, string | null, PublicLocale]
export type TagPageKey = readonly ['tag-albums', string, number, number, PublicLocale]

export const publicGallerySWRConfig = {
  dedupingInterval: 60_000,
  revalidateOnFocus: true,
  revalidateOnReconnect: true,
  refreshInterval: 0,
  revalidateFirstPage: true,
  persistSize: false
} as const

export function getGalleryPageKey(categorySlug?: string, initialPage = 1, locale: PublicLocale = 'vi') {
  return (pageIndex: number, previousPageData: GalleryPage | null): GalleryPageKey | null => {
    if (pageIndex === 0) {
      return ['gallery-albums', categorySlug ?? '', initialPage, null, locale]
    }

    if (!previousPageData?.pagination.hasMore || !previousPageData.pagination.nextCursor) {
      return null
    }

    return ['gallery-albums', categorySlug ?? '', initialPage, previousPageData.pagination.nextCursor, locale]
  }
}

export async function fetchGalleryPage(key: GalleryPageKey): Promise<GalleryPage> {
  const [, categorySlug, initialPage, cursor, locale] = key

  return listAlbums({
    status: 'published',
    category: categorySlug || undefined,
    limit: 8,
    cursor: cursor ?? undefined,
    page: cursor ? undefined : initialPage,
    sortBy: 'gallery'
  }, { locale })
}

export function getTagPageKey(slug: string, limit: number, locale: PublicLocale = 'vi') {
  return (pageIndex: number, previousPageData: TagAlbumsResponse | null): TagPageKey | null => {
    if (pageIndex === 0) {
      return ['tag-albums', slug, limit, 0, locale]
    }

    if (!previousPageData?.pagination.hasMore || previousPageData.pagination.nextOffset === null) {
      return null
    }

    return ['tag-albums', slug, limit, previousPageData.pagination.nextOffset, locale]
  }
}

export async function fetchTagPage(key: TagPageKey): Promise<TagAlbumsResponse> {
  const [, slug, limit, offset, locale] = key
  return getTagAlbums(slug, { limit, offset, locale })
}

function mergeUniqueAlbumPages(pages: readonly { data: Album[] }[] | null | undefined): Album[] {
  const seen = new Set<string>()
  const merged: Album[] = []

  for (const page of pages ?? []) {
    for (const album of page.data) {
      if (seen.has(album.id)) continue
      seen.add(album.id)
      merged.push(album)
    }
  }

  return merged
}

export function mergeAlbumPages(pages: readonly GalleryPage[] | null | undefined): Album[] {
  return mergeUniqueAlbumPages(pages)
}

export function mergeTagPages(pages: readonly TagAlbumsResponse[] | null | undefined): Album[] {
  return mergeUniqueAlbumPages(pages)
}
