export type GallerySearchParamValue = string | string[] | undefined

export type GallerySearchParams = Record<string, GallerySearchParamValue>

export type ParsedGalleryPage = {
  page: number
  explicit: boolean
}

const PAGE_PATTERN = /^[1-9]\d*$/

export function parseGalleryPageSearchParams(
  searchParams: GallerySearchParams,
): ParsedGalleryPage {
  const rawPage = searchParams.page

  if (rawPage === undefined) {
    return { page: 1, explicit: false }
  }

  if (Array.isArray(rawPage) || !PAGE_PATTERN.test(rawPage)) {
    throw new Error('Invalid gallery page')
  }

  const page = Number(rawPage)
  if (!Number.isSafeInteger(page) || page < 1) {
    throw new Error('Invalid gallery page')
  }

  return { page, explicit: true }
}

export function buildGalleryPageHref(path: string, page: number): string {
  if (!Number.isSafeInteger(page) || page < 1) {
    throw new Error('Invalid gallery page')
  }

  return page === 1 ? path : `${path}${path.includes('?') ? '&' : '?'}page=${page}`
}

/** An empty first page is an empty gallery; any later empty page is past the end. */
export function shouldNotFoundGalleryPage(page: number, albums: readonly unknown[]) {
  return page > 1 && albums.length === 0
}

export function addGalleryPageToTitle(
  title: string,
  page: number,
  translate = (source: string, values: { title: string; page: number }) =>
    source.replace('{title}', () => values.title).replace('{page}', String(values.page))
): string {
  const baseTitle = title.replace(/\s+- Trang \d+$/, '')
  return page <= 1 ? baseTitle : translate('{title} - Trang {page}', { title: baseTitle, page })
}
