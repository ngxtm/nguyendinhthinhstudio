import { getAlbumImageBatch, type AlbumImagePage } from '@/lib/api/images'
import type { Image } from '@/lib/api/albums'
import type { PublicLocale } from '@ndt/types'

export type AlbumImagePageKey = readonly ['album-images', string, string | null, PublicLocale]

export type AlbumImageConnection = {
  effectiveType?: string
  saveData?: boolean
}

const constrainedConnectionTypes = new Set(['slow-2g', '2g', '3g'])

export function getAlbumImagePrefetchPolicy(connection?: AlbumImageConnection | null) {
  const constrained = connection?.saveData === true || constrainedConnectionTypes.has(connection?.effectiveType ?? '')

  return {
    immediate: !constrained,
    rootMargin: constrained ? '0px 0px 1200px 0px' : '0px 0px 800px 0px'
  } as const
}

export function getAlbumImagePageKey(albumId: string, locale: PublicLocale = 'vi') {
  return (pageIndex: number, previousPageData: AlbumImagePage | null): AlbumImagePageKey | null => {
    if (pageIndex === 0) {
      return ['album-images', albumId, null, locale]
    }

    if (!previousPageData?.pagination.hasMore || !previousPageData.pagination.nextCursor) {
      return null
    }

    return ['album-images', albumId, previousPageData.pagination.nextCursor, locale]
  }
}

export async function fetchAlbumImagePage(key: AlbumImagePageKey): Promise<AlbumImagePage> {
  const [, albumId, cursor, locale] = key
  return getAlbumImageBatch(albumId, cursor ?? undefined, locale)
}

export function mergeAlbumImagePages(pages: readonly AlbumImagePage[] | null | undefined): Image[] {
  const seen = new Set<string>()
  const images: Image[] = []

  for (const page of pages ?? []) {
    for (const image of page.data) {
      if (seen.has(image.id)) continue
      seen.add(image.id)
      images.push(image)
    }
  }

  return images
}
