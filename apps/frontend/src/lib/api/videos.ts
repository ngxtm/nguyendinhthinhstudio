import type { PublicLocale } from '@ndt/types'
import { adminApiClient, publicApiClient } from './client'
import { withApiLocale } from '../i18n/locale'

export type Video = {
  id: string
  title: string
  description: string
  category: string
  featured: boolean
  published: boolean
  tiktokUrl?: string
  videoUrl?: string
  videoKey?: string
  posterUrl?: string
  autoPosterUrl?: string
  posterKey?: string
  duration?: number
  albumSlug?: string
  translations?: Record<string, { title: string; description: string }>
}

export type VideoCatalog = { videos: Video[]; categories: string[]; version?: string }
export const defaultCatalog: VideoCatalog = { videos: [], categories: [] }

export function getVideos(locale: PublicLocale = 'vi') {
  return publicApiClient<VideoCatalog>(withApiLocale('/videos', locale), { cache: 'no-store' })
}

export function getAdminVideos() {
  return adminApiClient<VideoCatalog>('/videos/admin', { cache: 'no-store' })
}

export function getTikTokPoster(tiktokUrl: string, signal?: AbortSignal) {
  return adminApiClient<{ posterUrl?: string }>('/videos/admin/tiktok-poster', {
    method: 'POST',
    body: JSON.stringify({ tiktokUrl }),
    signal
  })
}

export function saveVideos(catalog: VideoCatalog) {
  return adminApiClient<VideoCatalog>('/videos/admin', {
    method: 'PATCH',
    body: JSON.stringify(catalog, (key, value) => ['videoUrl', 'posterUrl', 'autoPosterUrl'].includes(key) ? undefined : value)
  })
}

export async function uploadVideoAsset(file: File, onProgress?: (percent: number) => void) {
  const body = new FormData()
  body.append('file', file)
  onProgress?.(0)
  const result = await adminApiClient<{ key: string; url: string; autoPosterUrl?: string }>('/videos/admin/assets', { method: 'POST', body })
  onProgress?.(100)
  return result
}
