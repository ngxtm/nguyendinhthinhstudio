/**
 * The albums a visitor keeps, as ids in their own browser: no account, no
 * cookie, and the studio never learns who saved what. Newest first.
 */
import { useSyncExternalStore } from 'react'

const key = 'ndt_saved_albums'
export const SAVED_ALBUMS_LIMIT = 50

const listeners = new Set<() => void>()
// React needs the same list back while nothing changed.
let last: { raw: string | null; ids: string[] } = { raw: null, ids: [] }

// Browsers may refuse storage altogether, and anyone can edit what is in it.
function readIds(): string[] {
  let raw: string | null = null
  try {
    raw = window.localStorage.getItem(key)
  } catch {
    // No storage, nothing saved.
  }
  if (raw === last.raw) return last.ids
  let value: unknown
  try {
    value = JSON.parse(raw ?? '[]')
  } catch {
    // Not ours: start over.
  }
  // A comma would split one id into two in the request.
  const ids = (Array.isArray(value) ? value : []).filter(
    (id): id is string => typeof id === 'string' && id !== '' && id.length <= 64 && !id.includes(',')
  )
  last = { raw, ids: [...new Set(ids)].slice(0, SAVED_ALBUMS_LIMIT) }
  return last.ids
}

function writeIds(ids: string[]): boolean {
  try {
    window.localStorage.setItem(key, JSON.stringify(ids))
  } catch {
    return false
  }
  listeners.forEach(listener => listener())
  return true
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  // Fired when another tab changes the list.
  window.addEventListener('storage', listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', listener)
  }
}

/** `undefined` until the browser has been asked, which is not the same as empty. */
export function useSavedAlbums(): string[] | undefined {
  return useSyncExternalStore<string[] | undefined>(subscribe, readIds, () => undefined)
}

export function toggleSavedAlbum(id: string): 'done' | 'full' | 'refused' {
  const ids = readIds()
  if (ids.includes(id)) return writeIds(ids.filter(saved => saved !== id)) ? 'done' : 'refused'
  if (ids.length >= SAVED_ALBUMS_LIMIT) return 'full'
  return writeIds([id, ...ids]) ? 'done' : 'refused'
}

export function forgetSavedAlbums(gone: string[]) {
  writeIds(readIds().filter(id => !gone.includes(id)))
}
