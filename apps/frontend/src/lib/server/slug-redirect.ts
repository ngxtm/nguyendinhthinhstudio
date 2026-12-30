import { notFound, permanentRedirect } from 'next/navigation'
import { publicApiClient } from '@/lib/api/client'

const pagePaths = {
  album: '/thu-vien',
  tag: '/thu-vien/tag',
  category: '/thu-vien/danh-muc'
} as const

/**
 * For a gallery page with nothing at its address: the record may only have moved.
 * `search` keeps the query string the new page still understands.
 */
export async function redirectOldSlugOrNotFound(
  type: keyof typeof pagePaths,
  slug: string,
  search = ''
): Promise<never> {
  const current = await publicApiClient<{ slug: string }>(
    `/slug-redirects?${new URLSearchParams({ type, slug })}`,
    { cache: 'no-store' }
  ).then(
    moved => moved.slug,
    // Without an answer the address stays what it was: not found.
    () => null
  )
  if (current) permanentRedirect(`${pagePaths[type]}/${encodeURIComponent(current)}${search}`)
  notFound()
}
