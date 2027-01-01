import type { Metadata } from 'next'
import { ApiError, getTagAlbums } from '@/lib/api'
import { absoluteUrl } from '@/lib/seo'
import TagGalleryClient from './TagGalleryClient'
import { getPublicLocalization, getSiteRequest } from '@/lib/i18n/server'
import { localeDetails } from '@/lib/i18n/locale'
import { redirectOldSlugOrNotFound } from '@/lib/server/slug-redirect'

type PageParams = {
  params: Promise<{
    slug: string
  }>
}

export const revalidate = 60

export async function generateMetadata({ params }: PageParams): Promise<Metadata> {
  const [{ slug: rawSlug }, { locale, t }] = await Promise.all([params, getPublicLocalization()])
  const slug = decodeURIComponent(rawSlug)

  try {
    const response = await getTagAlbums(slug, { limit: 1, offset: 0, locale })
    const tagName = response.tag.name
    const description =
      response.tag.description || t('Khám phá các album thuộc tag {0} tại NDTStudio.', { 0: tagName })
    const pageTitle = t('{0} | Thư viện ảnh', { 0: tagName })
    const canonical = absoluteUrl(`/thu-vien/tag/${response.tag.slug}`)
    const isIndexable = response.pagination.hasPrimary

    return {
      title: { absolute: pageTitle },
      description,
      alternates: { canonical },
      robots: { index: isIndexable, follow: true },
      openGraph: {
        type: 'website',
        locale: localeDetails[locale].openGraph,
        siteName: 'NDTStudio',
        title: pageTitle,
        description,
        url: canonical
      }
    }
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      return {
        title: t('Tag không tồn tại | Thư viện ảnh'),
        robots: { index: false, follow: true }
      }
    }

    return {
      title: t('Thư viện ảnh'),
      robots: { index: false, follow: true }
    }
  }
}

export default async function TagGalleryPage({ params }: PageParams) {
  const [{ slug: rawSlug }, { locale }] = await Promise.all([params, getSiteRequest()])
  const slug = decodeURIComponent(rawSlug)

  try {
    const initial = await getTagAlbums(slug, { limit: 20, offset: 0, locale })

    return (
      <div className="px-4 md:px-8 lg:px-16">
        <TagGalleryClient
          slug={slug}
          initialTag={initial.tag}
          initialAlbums={initial.data}
          initialPagination={initial.pagination}
        />
      </div>
    )
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      return redirectOldSlugOrNotFound('tag', slug)
    }

    throw error
  }
}
