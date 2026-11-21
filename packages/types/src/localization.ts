import type localization from '../public-localization.json'

export type PublicLocale = keyof typeof localization.locales
export type TranslationLocale = Exclude<PublicLocale, 'vi'>
export type TranslatableResource = keyof typeof localization.fields
export type ContentTranslation = Record<string, string | null>
