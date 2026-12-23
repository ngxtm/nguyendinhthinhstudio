import { getGalleryFilterOptions, listAlbums } from '@/lib/api'
import { businessProfile } from '@/config/business'
import { galleryFiltersHref, hasGalleryFilters, parseGalleryFilters, toAlbumFilter } from '@/lib/gallery-filters'
import { createPublicMetadata } from '@/lib/seo'
import Link from 'next/link'
import { notFound, permanentRedirect, redirect } from 'next/navigation'
import {
  addGalleryPageToTitle,
  parseGalleryPageSearchParams,
  shouldNotFoundGalleryPage,
  type GallerySearchParams
} from '@/lib/gallery-pagination'
import GalleryClient from './GalleryClient'
import GalleryFilters from './GalleryFilters'
import { getPublicLocalization } from '@/lib/i18n/server'

export const revalidate = 60

const GALLERY_TITLE = 'Thư viện ảnh NDTStudio'
const GALLERY_DESCRIPTION = 'Khám phá các album và concept nhiếp ảnh đã xuất bản của NDTStudio tại Nha Trang.'

type Props = { searchParams: Promise<GallerySearchParams> }

function getPageFromSearchParams(searchParams: GallerySearchParams) {
  try {
    return parseGalleryPageSearchParams(searchParams)
  } catch {
    notFound()
  }
}

export async function generateMetadata({ searchParams }: Props) {
  const [query, { locale, t }] = await Promise.all([searchParams, getPublicLocalization()])
  const filters = parseGalleryFilters(query)
  let page = 1
  try {
    page = parseGalleryPageSearchParams(query).page
  } catch {
    // The page itself returns a 404 for malformed values; keep metadata generation safe.
  }

  return createPublicMetadata({
    title: addGalleryPageToTitle(t(GALLERY_TITLE), page, t),
    description: t(GALLERY_DESCRIPTION),
    locale,
    path: galleryFiltersHref(filters, page),
    // Every combination would be another near-copy of the gallery in search results.
    index: !hasGalleryFilters(filters)
  })
}

export default async function GalleryPage({ searchParams }: Props) {
  const [query, { locale, t }] = await Promise.all([searchParams, getPublicLocalization()])
  const { page, explicit } = getPageFromSearchParams(query)
  const filters = parseGalleryFilters(query)
  const filter = toAlbumFilter(filters)
  const filtered = hasGalleryFilters(filters)
  if (explicit && page === 1) permanentRedirect(galleryFiltersHref(filters))

  // Without the counts the gallery still works, only without the filter bar.
  const optionsRequest = getGalleryFilterOptions(filter, locale).catch(error => {
    console.error('Failed to load gallery filters:', error)
    return null
  })

  const initial = await listAlbums({
    ...filter,
    status: 'published',
    limit: 8,
    sortBy: 'gallery',
    page
  }, { locale })

  const options = await optionsRequest

  if (shouldNotFoundGalleryPage(page, initial.pagination, true)) {
    // An album may have left this filter since the link was made.
    if (filtered) redirect(galleryFiltersHref(filters))
    notFound()
  }

  return (
    <GalleryClient
      initialAlbums={initial.data}
      initialPagination={initial.pagination}
      initialPage={page}
      basePath={galleryFiltersHref(filters)}
      filter={filter}
      toolbar={options && <GalleryFilters filters={filters} options={options} />}
      empty={
        filtered ? (
          <div className="space-y-5 text-neutral-600 dark:text-neutral-300">
            <p>{t('Chưa có bộ ảnh phù hợp. Bạn thử bớt bộ lọc hoặc hỏi studio qua Zalo.')}</p>
            <p className="flex flex-wrap justify-center gap-6 font-medium text-neutral-900 underline underline-offset-4 dark:text-neutral-100">
              <Link href="/thu-vien">{t('Xem tất cả bộ ảnh')}</Link>
              <a href={businessProfile.zaloUrl} target="_blank" rel="noopener noreferrer">
                {t('Hỏi qua Zalo')}
              </a>
            </p>
          </div>
        ) : undefined
      }
    />
  )
}
