import type { PublicLocale } from '@ndt/types'
import type { Messages } from './messages'

const publicCatalogs = {
  en: () => import('./catalogs/public/en.json', { with: { type: 'json' } }).then(module => module.default),
  ru: () => import('./catalogs/public/ru.json', { with: { type: 'json' } }).then(module => module.default),
  'zh-Hans': () => import('./catalogs/public/zh-Hans.json', { with: { type: 'json' } }).then(module => module.default),
  'zh-Hant': () => import('./catalogs/public/zh-Hant.json', { with: { type: 'json' } }).then(module => module.default)
}

const pricingCatalogs = {
  en: () => import('./catalogs/pricing/en.json', { with: { type: 'json' } }).then(module => module.default),
  ru: () => import('./catalogs/pricing/ru.json', { with: { type: 'json' } }).then(module => module.default),
  'zh-Hans': () => import('./catalogs/pricing/zh-Hans.json', { with: { type: 'json' } }).then(module => module.default),
  'zh-Hant': () => import('./catalogs/pricing/zh-Hant.json', { with: { type: 'json' } }).then(module => module.default)
}

export function loadPublicMessages(locale: PublicLocale): Promise<Messages> {
  return locale === 'vi' ? Promise.resolve({}) : publicCatalogs[locale]()
}

export function loadPricingMessages(locale: PublicLocale): Promise<Messages> {
  return locale === 'vi' ? Promise.resolve({}) : pricingCatalogs[locale]()
}
