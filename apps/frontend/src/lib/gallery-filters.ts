import { buildGalleryPageHref, type GallerySearchParams } from './gallery-pagination'

export type GalleryFilters = { category: string; tags: string[]; search: string }

// The API refuses longer filters.
export const MAX_FILTER_TAGS = 5
export const MAX_SEARCH_LENGTH = 100
const SLUG = /^[\p{L}\p{N}_-]{1,100}$/u

export function normalizeSearch(value: string) {
  return value.replace(/\s+/g, ' ').trim().slice(0, MAX_SEARCH_LENGTH).trim()
}

/** Anyone can edit the address, so keep only what the API accepts. */
export function parseGalleryFilters(params: GallerySearchParams): GalleryFilters {
  const first = (value: GallerySearchParams[string]) => (Array.isArray(value) ? value[0] : value) ?? ''
  const tags = [params.tag ?? []]
    .flat()
    .flatMap(value => value.split(','))
    .filter(slug => SLUG.test(slug))
  const category = first(params.category)
  return {
    category: SLUG.test(category) ? category : '',
    // Sorted, so the same choice always has the same address.
    tags: [...new Set(tags)].slice(0, MAX_FILTER_TAGS).sort(),
    search: normalizeSearch(first(params.search))
  }
}

export function hasGalleryFilters({ category, tags, search }: GalleryFilters) {
  return Boolean(category || tags.length || search)
}

/** The filters as the album API expects them. */
export function toAlbumFilter({ category, tags, search }: GalleryFilters) {
  return {
    ...(category && { category }),
    ...(tags.length > 0 && { tag: tags.join(',') }),
    ...(search && { search })
  }
}

export function galleryFiltersHref(filters: GalleryFilters, page = 1) {
  const query = new URLSearchParams(toAlbumFilter(filters)).toString().replaceAll('%2C', ',')
  return buildGalleryPageHref(query ? `/thu-vien?${query}` : '/thu-vien', page)
}
