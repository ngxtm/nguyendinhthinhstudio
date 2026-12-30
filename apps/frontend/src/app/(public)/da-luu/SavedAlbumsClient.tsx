'use client'

import Link from 'next/link'
import Masonry from 'react-masonry-css'
import useSWR from 'swr'
import { getAlbums } from '@/lib/api/albums'
import { useLocalization } from '@/lib/i18n/client'
import { forgetSavedAlbums, SAVED_ALBUMS_LIMIT, useSavedAlbums } from '@/lib/saved-albums'
import AlbumCard from '../thu-vien/AlbumPreviewCard'

export default function SavedAlbumsClient() {
  const { locale, t } = useLocalization()
  const ids = useSavedAlbums()
  const { data, error, mutate } = useSWR(
    ids?.length ? ['saved-albums', locale, ids.join(',')] : null,
    async ([, , wanted]) => {
      const { data } = await getAlbums({ ids: wanted, limit: SAVED_ALBUMS_LIMIT }, { locale })
      return { asked: wanted.split(','), albums: data }
    },
    // Removing one album must not blank the page while the list reloads.
    { keepPreviousData: true, revalidateOnFocus: false, shouldRetryOnError: false }
  )

  const found = new Map(data?.albums.map(album => [album.id, album]))
  // The browser's order, not the server's: newest save first.
  const albums = ids?.flatMap(id => found.get(id) ?? []) ?? []
  const gone = ids?.filter(id => data?.asked.includes(id) && !found.has(id)) ?? []
  const loading = ids === undefined || (ids.length > 0 && !data && !error)

  return (
    <div className="mx-auto max-w-[120rem] px-4 py-10 sm:py-14 md:px-8 lg:px-16">
      <div className="mb-8 text-center">
        <h1 className="text-3xl font-bold tracking-tight text-neutral-900 dark:text-neutral-100 sm:text-4xl">
          {t('Bộ ảnh đã lưu')}
        </h1>
        <p className="mt-3 text-sm text-neutral-600 dark:text-neutral-300">{t('Danh sách chỉ lưu trên thiết bị này.')}</p>
      </div>

      {loading && <p className="py-20 text-center text-neutral-500">{t('Đang tải…')}</p>}

      {ids?.length === 0 && (
        <div className="py-20 text-center">
          <p className="text-neutral-600 dark:text-neutral-300">
            {t('Chưa lưu bộ ảnh nào. Bấm trái tim ở một bộ ảnh để xem lại sau.')}
          </p>
          <Link href="/thu-vien" className="mt-4 inline-block font-medium underline underline-offset-4">
            {t('Xem thư viện')}
          </Link>
        </div>
      )}

      {error && !!ids?.length && (
        <div className="py-6 text-center">
          <p className="text-red-600 dark:text-red-400">{t('Không tải được bộ ảnh đã lưu.')}</p>
          <button type="button" onClick={() => void mutate()} className="mt-2 font-medium underline underline-offset-4">
            {t('Thử lại')}
          </button>
        </div>
      )}

      {gone.length > 0 && (
        <p className="mb-6 text-center text-sm text-neutral-600 dark:text-neutral-300">
          {t('{count} bộ đã lưu không còn hiển thị.', { count: gone.length })}{' '}
          <button type="button" onClick={() => forgetSavedAlbums(gone)} className="font-medium underline underline-offset-4">
            {t('Xoá khỏi danh sách')}
          </button>
        </p>
      )}

      {albums.length > 0 && (
        <Masonry
          breakpointCols={{ default: 4, 1280: 3, 1024: 3, 768: 2, 640: 2 }}
          className="-ml-2 flex w-auto md:-ml-3"
          columnClassName="bg-clip-padding pl-2 md:pl-3"
        >
          {albums.map(album => (
            <AlbumCard key={album.id} album={album} animationDelay={0} />
          ))}
        </Masonry>
      )}
    </div>
  )
}
