/**
 * Contact click statistics
 */

import { adminApiClient, publicApiClient } from './client'

export type ContactChannel = 'zalo' | 'phone' | 'facebook' | 'tiktok'
export type ContactStatsDays = 7 | 30 | 90

export interface ContactStats {
  days: ContactStatsDays
  /** First day with data (YYYY-MM-DD, Vietnam time), null before any. */
  since: string | null
  channels: Record<ContactChannel, number>
  albums: { id: string; title: string; slug: string; clicks: number; views: number }[]
}

export function recordContactClick(channel: ContactChannel, albumSlug?: string): Promise<void> {
  const body = new URLSearchParams({ channel })
  if (albumSlug) body.set('albumSlug', albumSlug)
  return publicApiClient('/stats/contact-clicks', {
    method: 'POST',
    body,
    // A form body needs no preflight, and keepalive lets it finish after the page is left.
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    keepalive: true
  })
}

export function getContactStats(days: ContactStatsDays, signal?: AbortSignal): Promise<ContactStats> {
  return adminApiClient(`/stats/contact?days=${days}`, { signal, cache: 'no-store' })
}
