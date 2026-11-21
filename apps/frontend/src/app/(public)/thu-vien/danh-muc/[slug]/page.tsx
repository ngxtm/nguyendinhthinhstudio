import Script from 'next/script'
import { notFound, permanentRedirect } from 'next/navigation'
import { ApiError } from '@/lib/api'
import { absoluteUrl, serializeStructuredData } from '@/lib/seo'
import {
  parseGalleryPageSearchParams,
  shouldNotFoundGalleryPage,
  type GallerySearchParams
} from '@/lib/gallery-pagination'
import GalleryClient from '../../GalleryClient'
import { getCategoryLandingData, getCategoryMetadata } from './category-data'
import { getPublicLocalization } from '@/lib/i18n/server'

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<GallerySearchParams> }

export const revalidate = 60

export async function generateMetadata({ params, searchParams }: Props) {
  const [{ slug: rawSlug }, { locale, t }] = await Promise.all([params, getPublicLocalization()])
  const slug = decodeURIComponent(rawSlug)
  let page = 1
  try {
    page = parseGalleryPageSearchParams(await searchParams).page
  } catch {
    // The page itself returns a 404 for malformed values; keep metadata generation safe.
  }

  return getCategoryMetadata(slug, page, locale, t)
}

export default async function CategoryGalleryPage({ params, searchParams }: Props) {
  const [{ slug: rawSlug }, { locale, t }] = await Promise.all([params, getPublicLocalization()])
  const slug = decodeURIComponent(rawSlug)
  let parsedPage: ReturnType<typeof parseGalleryPageSearchParams>
  try {
    parsedPage = parseGalleryPageSearchParams(await searchParams)
  } catch {
    notFound()
  }
  const { page, explicit } = parsedPage!
  if (explicit && page === 1) permanentRedirect(`/thu-vien/danh-muc/${slug}`)
  let data: Awaited<ReturnType<typeof getCategoryLandingData>>

  try {
    data = await getCategoryLandingData(slug, page, locale)
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) notFound()
    throw error
  }

  const { category, albums } = data
  if (shouldNotFoundGalleryPage(page, albums.pagination, false)) notFound()
  const galleryDescription = category.description || t('Các album thuộc danh mục {0}.', { 0: category.name })
  const canonical = absoluteUrl(
    page === 1 ? `/thu-vien/danh-muc/${category.slug}` : `/thu-vien/danh-muc/${category.slug}?page=${page}`
  )
  const breadcrumb = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: t('Trang chủ'), item: absoluteUrl('/') },
      { '@type': 'ListItem', position: 2, name: t('Thư viện'), item: absoluteUrl('/thu-vien') },
      {
        '@type': 'ListItem',
        position: 3,
        name: category.name,
        item: absoluteUrl(`/thu-vien/danh-muc/${category.slug}`)
      }
    ]
  }
  const imageGallery = {
    '@context': 'https://schema.org',
    '@type': 'ImageGallery',
    inLanguage: locale,
    name: category.name,
    description: galleryDescription,
    url: canonical,
    creator: {
      '@type': 'Organization',
      name: 'NDTStudio',
      url: absoluteUrl('/')
    },
    associatedMedia: albums.data.flatMap(album =>
      album.coverImage
        ? [
            {
              '@type': 'ImageObject',
              name: album.title,
              contentUrl: album.coverImage.largeUrl,
              thumbnail: album.coverImage.thumbnailUrl,
              caption: album.title,
              url: absoluteUrl(`/thu-vien/${album.slug}`)
            }
          ]
        : []
    )
  }

  return (
    <>
      <GalleryClient
        initialAlbums={albums.data}
        initialPagination={albums.pagination}
        initialPage={page}
        basePath={`/thu-vien/danh-muc/${category.slug}`}
        categorySlug={category.slug}
        title={category.name}
        description={galleryDescription}
      />
      <Script
        id="category-breadcrumb-schema"
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeStructuredData(breadcrumb) }}
      />
      <Script
        id="category-image-gallery-schema"
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeStructuredData(imageGallery) }}
      />
    </>
  )
}
