import type { ContactChannel } from './api/stats'

const FACEBOOK_HOSTS = ['facebook.com', 'www.facebook.com', 'm.facebook.com']
const TIKTOK_HOSTS = ['tiktok.com', 'www.tiktok.com']

/** The contact channel an absolute link leads to, or null for any other link. */
export function contactChannel(href: string): ContactChannel | null {
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return null
  }
  if (url.protocol === 'tel:') return 'phone'
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  if (url.hostname === 'zalo.me') return 'zalo'
  // Share links post our page to the visitor's friends. They do not reach the studio.
  if (FACEBOOK_HOSTS.includes(url.hostname)) {
    return /^\/(sharer|sharer\.php|share|share\.php|dialog)(\/|$)/.test(url.pathname) ? null : 'facebook'
  }
  // Only the profile. Links to watch a video are not a way to get in touch.
  if (TIKTOK_HOSTS.includes(url.hostname) && /^\/@[^/]+\/?$/.test(url.pathname)) return 'tiktok'
  return null
}

/** The album slug when the path is an album page. */
export function albumSlugFromPath(pathname: string): string | undefined {
  const segment = /^\/thu-vien\/([^/]+)\/?$/.exec(pathname)?.[1]
  if (!segment || segment === 'danh-muc' || segment === 'tag') return undefined
  try {
    const slug = decodeURIComponent(segment)
    return slug.includes('/') ? undefined : slug
  } catch {
    return undefined
  }
}
