import localization from '@ndt/types/public-localization.json'
import type { PublicLocale, TranslationLocale } from '@ndt/types'

export const DEFAULT_LOCALE = 'vi'
export const LOCALE_COOKIE = 'ndt_locale'
export const localeDetails = localization.locales
export const publicLocales = Object.keys(localeDetails) as PublicLocale[]
export const translationLocales = publicLocales.filter((locale): locale is TranslationLocale => locale !== DEFAULT_LOCALE)

export function isPublicLocale(value: unknown): value is PublicLocale {
  return typeof value === 'string' && Object.hasOwn(localeDetails, value)
}

export function parseLocale(value: unknown): PublicLocale {
  return isPublicLocale(value) ? value : DEFAULT_LOCALE
}

export function withApiLocale(endpoint: string, locale: PublicLocale = DEFAULT_LOCALE): string {
  if (locale === DEFAULT_LOCALE) return endpoint
  return `${endpoint}${endpoint.includes('?') ? '&' : '?'}locale=${encodeURIComponent(locale)}`
}
