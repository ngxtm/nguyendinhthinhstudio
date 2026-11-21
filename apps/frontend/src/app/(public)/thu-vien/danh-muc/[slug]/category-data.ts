import type { Metadata } from 'next'
import { ApiError } from '@/lib/api/client'
import { addGalleryPageToTitle } from '@/lib/gallery-pagination'
import { localeDetails } from '@/lib/i18n/locale'
import { sourceText, type Translate } from '@/lib/i18n/messages'
import { absoluteUrl, DEFAULT_SOCIAL_IMAGE } from '@/lib/seo'
import { cache } from 'react'
import { getPublicCategoryBySlug, listAlbums } from '@/lib/api'
import type { PublicLocale } from '@ndt/types'

export const getCategoryLandingData = cache(async (slug: string, page = 1, locale?: PublicLocale) => {
  const categoryPromise = getPublicCategoryBySlug(slug, locale)
  const albumsPromise = listAlbums({
    status: 'published',
    category: slug,
    limit: 8,
    sortBy: 'gallery',
    page
  }, { locale })
  const [category, albums] = await Promise.all([categoryPromise, albumsPromise])
  return { category, albums }
})

export async function getCategoryMetadata(
  slug: string,
  page = 1,
  locale: PublicLocale = 'vi',
  t: Translate = sourceText
): Promise<Metadata> {
  try {
    const { category, albums } = await getCategoryLandingData(slug, page, locale)
    const previewAlbum = albums.data.find(album => album.coverImage?.largeUrl)
    const socialImage = previewAlbum?.coverImage?.largeUrl || DEFAULT_SOCIAL_IMAGE
    const isIndexable = category.albumCount > 0
    const title = addGalleryPageToTitle(t('{name} | Thư viện ảnh NDTStudio', { name: category.name }), page, t)
    const description = category.description || t('Khám phá các album {0} đã xuất bản của NDTStudio.', { 0: category.name })
    const canonical = absoluteUrl(
      page === 1 ? `/thu-vien/danh-muc/${category.slug}` : `/thu-vien/danh-muc/${category.slug}?page=${page}`
    )

    return {
      title: { absolute: title },
      description,
      alternates: { canonical },
      robots: { index: isIndexable, follow: true },
      openGraph: {
        type: 'website',
        locale: localeDetails[locale].openGraph,
        siteName: 'NDTStudio',
        title,
        description,
        url: canonical,
        images: [{ url: socialImage, alt: previewAlbum?.title || 'NDTStudio' }]
      },
      twitter: {
        card: 'summary_large_image',
        title,
        description,
        images: [socialImage]
      }
    }
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      return { title: t('Danh mục không tồn tại'), robots: { index: false, follow: true } }
    }
    throw error
  }
}
