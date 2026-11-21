import { listAlbums } from '@/lib/api'
import { createPublicMetadata } from '@/lib/seo'
import { notFound, permanentRedirect } from 'next/navigation'
import {
  addGalleryPageToTitle,
  parseGalleryPageSearchParams,
  shouldNotFoundGalleryPage,
  type GallerySearchParams
} from '@/lib/gallery-pagination'
import GalleryClient from './GalleryClient'
import { getPublicLocalization, getSiteRequest } from '@/lib/i18n/server'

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
  const { locale, t } = await getPublicLocalization()
  let page = 1
  try {
    page = parseGalleryPageSearchParams(await searchParams).page
  } catch {
    // The page itself returns a 404 for malformed values; keep metadata generation safe.
  }

  return createPublicMetadata({
    title: addGalleryPageToTitle(t(GALLERY_TITLE), page, t),
    description: t(GALLERY_DESCRIPTION),
    locale,
    path: page === 1 ? '/thu-vien' : `/thu-vien?page=${page}`
  })
}

export default async function GalleryPage({ searchParams }: Props) {
  const [query, { locale }] = await Promise.all([searchParams, getSiteRequest()])
  const { page, explicit } = getPageFromSearchParams(query)
  if (explicit && page === 1) permanentRedirect('/thu-vien')

  const initial = await listAlbums({
    status: 'published',
    limit: 8,
    sortBy: 'gallery',
    page
  }, { locale })

  if (shouldNotFoundGalleryPage(page, initial.pagination, true)) notFound()

  return (
    <GalleryClient
      initialAlbums={initial.data}
      initialPagination={initial.pagination}
      initialPage={page}
      basePath="/thu-vien"
    />
  )
}
