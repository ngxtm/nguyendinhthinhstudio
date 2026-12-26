import { adminApiClient } from './client'

export type LabelKind = 'tag' | 'category'

export type AlbumReview = {
  id: string
  scanId: string
  label: string
  kind: LabelKind
  stale: boolean
  score: number
  provider: 'omniroute' | 'cloudflare'
  album: { id: string; slug: string; title: string; thumbnailUrl: string | null }
}

export type AlbumScan = {
  id: string
  label: string
  kind: LabelKind
  labelId: string
  renamed: boolean
  meaningChanged: boolean
  status: 'queued' | 'running' | 'paused' | 'failed' | 'completed'
  total: number | null
  processed: number
  skipped: number
  lastError: string | null
  pendingCount: number
  createdAt: string
}

type Page<T> = { items: T[]; page: number; pageSize: number; total: number }
type ScanPage = Page<AlbumScan> & {
  enabled: boolean
  autoScan: boolean
  activeCount: number
  pendingCount: number
}

const base = '/albums/admin/ai-suggestions'

export async function loadSuggestions(tab: 'reviews' | 'scans', page: number, scanId?: string) {
  const params = new URLSearchParams({ page: String(page) })
  if (scanId) params.set('scanId', scanId)
  const readReviews = () => adminApiClient<Page<AlbumReview>>(base + '/reviews?' + params)
  const [scans, reviews] = await Promise.all([
    adminApiClient<ScanPage>(base + '/scans?page=' + (tab === 'scans' ? page : 1)),
    tab === 'reviews' ? readReviews() : null
  ])
  // The last result may commit between these requests. Once polling stops,
  // reconcile a mismatched count (or a filtered job outside the first page) once.
  if (reviews && !scans.activeCount) {
    const pending = scanId ? scans.items.find(scan => scan.id === scanId)?.pendingCount : scans.pendingCount
    if (pending !== reviews.total) return { scans, reviews: await readReviews() }
  }
  return { scans, reviews }
}

export type LabelGuidance = { meaning: string; excludedTagIds?: string[] }

export function getLabelGuidance(kind: LabelKind, id: string) {
  const labels = kind === 'tag' ? '/tags/' : '/categories/'
  return adminApiClient<LabelGuidance>(labels + encodeURIComponent(id) + '/ai-guidance', { cache: 'no-store' })
}

export function draftLabelMeaning(kind: LabelKind, name: string, id?: string) {
  return adminApiClient<{ meaning: string; covers: number }>(base + '/meaning', {
    method: 'POST',
    body: JSON.stringify({ kind, name, ...(id && target(kind, id)) })
  })
}

export type SuggestedLabel = { id: string; name: string; slug: string; score: number }
export type MissingLabels = { tags: SuggestedLabel[]; categories: SuggestedLabel[] }

/** Asks AI which labels a published album lacks. Nothing is saved. */
export async function suggestMissingLabels(albumId: string) {
  const missing: MissingLabels = { tags: [], categories: [] }
  let page: number | null = 1
  // Each page checks a limited number of labels.
  while (page) {
    const result: MissingLabels & { nextPage: number | null } = await adminApiClient(
      '/albums/admin/' + encodeURIComponent(albumId) + '/ai-suggestions',
      { method: 'POST', body: JSON.stringify({ page }) }
    )
    missing.tags.push(...result.tags)
    missing.categories.push(...result.categories)
    page = result.nextPage
  }
  return missing
}

export type ReviewAction = 'approve' | 'dismiss'

function target(kind: LabelKind, id: string) {
  return { [kind === 'tag' ? 'tagId' : 'categoryId']: id }
}

export async function scanSize(kind: LabelKind, id: string) {
  const query = new URLSearchParams({ ...target(kind, id), limit: '1', includeTotal: 'true' })
  const result = await adminApiClient<{ total: number }>(base + '/candidates?' + query)
  return result.total
}

export function startScan(kind: LabelKind, id: string) {
  return adminApiClient<{ id: string }>(base + '/scans', {
    method: 'POST',
    body: JSON.stringify(target(kind, id))
  })
}

export function controlScan(id: string, action: 'pause' | 'resume') {
  return adminApiClient<{ id: string }>(base + '/scans/' + encodeURIComponent(id) + '/' + action, { method: 'POST' })
}

export function decideReviews(action: ReviewAction, ids: string[]) {
  return adminApiClient<{ approved: number; dismissed: number; skipped: number }>(base + '/reviews', {
    method: 'POST',
    body: JSON.stringify({ action, ids })
  })
}
