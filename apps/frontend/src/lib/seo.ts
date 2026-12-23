import type { Metadata } from 'next'
import type { PublicLocale } from '@ndt/types'
import { STUDIO_NAME } from '@/config/brand'
import { localeDetails } from './i18n/locale'

export const SITE_URL = 'https://ndtstudio.com.vn'

export function absoluteUrl(path: string): string {
  return new URL(path, SITE_URL).toString()
}

export const DEFAULT_SOCIAL_IMAGE = absoluteUrl('/share_home_v3.jpg')

export function serializeStructuredData(data: object): string {
  return JSON.stringify(data).replaceAll('<', '\\u003c')
}

export function createPublicMetadata({
  title,
  description,
  path,
  image,
  index = true,
  locale = 'vi'
}: {
  title: string
  description: string
  path: string
  image?: string
  index?: boolean
  locale?: PublicLocale
}): Metadata {
  const canonical = absoluteUrl(path)
  const socialImage = image || DEFAULT_SOCIAL_IMAGE

  return {
    title: { absolute: title },
    description,
    alternates: { canonical },
    ...(!index && { robots: { index: false, follow: true } }),
    openGraph: {
      type: 'website',
      locale: localeDetails[locale].openGraph,
      siteName: STUDIO_NAME,
      title,
      description,
      url: canonical,
      images: [socialImage]
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [socialImage]
    }
  }
}
