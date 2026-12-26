export type AlbumFilter = 'all' | 'published' | 'draft'

export type AdminAlbumListContext = {
  page: number
  filter: AlbumFilter
  search: string
  category?: string
  tag?: string
  untagged?: true
}

type SearchParamsLike = {
  get: (name: string) => string | null
}

export function parseAdminAlbumListContext(searchParams: SearchParamsLike): AdminAlbumListContext {
  const rawPage = searchParams.get('page')
  const parsedPage = rawPage ? Number(rawPage) : NaN
  const page = Number.isInteger(parsedPage) && parsedPage > 0 ? parsedPage : 1
  const status = searchParams.get('status')
  const filter: AlbumFilter = status === 'published' || status === 'draft' ? status : 'all'
  const category = searchParams.get('category')
  const tag = searchParams.get('tag')
  const untagged = searchParams.get('untagged') === 'true'

  return {
    page,
    filter,
    search: searchParams.get('search') ?? '',
    ...(category && { category }),
    // An album cannot have a tag and have none.
    ...(untagged ? { untagged } : tag && { tag })
  }
}

export function serializeAdminAlbumListContext(context: AdminAlbumListContext): string {
  const searchParams = new URLSearchParams()

  if (context.page > 1) {
    searchParams.set('page', String(context.page))
  }

  if (context.filter !== 'all') {
    searchParams.set('status', context.filter)
  }

  const search = context.search.trim()
  if (search) {
    searchParams.set('search', search)
  }

  if (context.category) searchParams.set('category', context.category)
  if (context.tag) searchParams.set('tag', context.tag)
  if (context.untagged) searchParams.set('untagged', 'true')

  return searchParams.toString()
}

export function getAdminAlbumListHref(context: AdminAlbumListContext): string {
  const query = serializeAdminAlbumListContext(context)
  return `/admin/albums${query ? `?${query}` : ''}`
}

export function getAdminAlbumDetailHref(slug: string, context: AdminAlbumListContext): string {
  const query = serializeAdminAlbumListContext(context)
  return `/admin/albums/${slug}${query ? `?${query}` : ''}`
}

export function getAdminAlbumEditHref(slug: string, context: AdminAlbumListContext): string {
  const query = serializeAdminAlbumListContext(context)
  return `/admin/albums/${slug}/edit${query ? `?${query}` : ''}`
}
