import localization from '@ndt/types/public-localization.json';
import type { TranslationLocale } from '@ndt/types';

export const PRICING_SETTINGS_PREFIX = 'pricing.';
export const PRICING_CONTENT_MAX_LINES = 20;
export const PRICING_CONTENT_MAX_LINE_LENGTH = 200;
export const PRICING_TRANSLATION_LOCALES = Object.keys(
  localization.locales,
).filter((locale) => locale !== 'vi') as TranslationLocale[];
