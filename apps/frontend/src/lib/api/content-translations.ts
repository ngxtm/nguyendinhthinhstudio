import type { ContentTranslation, TranslatableResource, TranslationLocale } from '@ndt/types'
import { adminApiClient } from './client'

export type ContentTranslations = Partial<Record<TranslationLocale, ContentTranslation>>

function translationPath(resource: TranslatableResource, id: string) {
  return `/content-translations/${resource}/${encodeURIComponent(id)}`
}

export function getContentTranslations(resource: TranslatableResource, id: string, signal?: AbortSignal) {
  return adminApiClient<ContentTranslations>(translationPath(resource, id), { signal, cache: 'no-store' })
}

export function saveContentTranslation(
  resource: TranslatableResource,
  id: string,
  locale: TranslationLocale,
  fields: ContentTranslation
) {
  return adminApiClient<ContentTranslation>(`${translationPath(resource, id)}/${locale}`, {
    method: 'PATCH',
    body: JSON.stringify(fields)
  })
}
