'use client'

import { Suspense, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import useSWR from 'swr'
import { ChevronLeft, ChevronRight, ListChecks, RefreshCw, ScanSearch, Sparkles, X } from 'lucide-react'
import { toast } from 'sonner'
import { loadSuggestions, type AlbumScan } from '@/lib/api/album-suggestions'
import { primary, secondary } from './Dialog'
import ReviewList from './ReviewList'
import ScanDialog from './ScanDialog'
import ScanList from './ScanList'

type Tab = 'reviews' | 'scans'

function Suggestions() {
  const params = useSearchParams()
  const [tab, setTab] = useState<Tab>(params.get('tab') === 'scans' ? 'scans' : 'reviews')
  const [filter, setFilter] = useState<AlbumScan>()
  const [page, setPage] = useState(1)
  const [starting, setStarting] = useState(false)
  const [coverRetry, setCoverRetry] = useState(0)
  const { data, error, isValidating, mutate } = useSWR(
    ['album-suggestions', tab, page, filter?.id],
    () => loadSuggestions(tab, page, filter?.id),
    {
      dedupingInterval: 0,
      shouldRetryOnError: false,
      onSuccess: result => {
        const { total, pageSize } = result.reviews ?? result.scans
        const lastPage = Math.max(1, Math.ceil(total / pageSize))
        if (page > lastPage) setPage(lastPage)
      },
      refreshInterval: result => (result?.scans.enabled && result.scans.activeCount ? 4000 : 0)
    }
  )
  const reviews = data?.reviews
  const scans = data?.scans
  const current = reviews ?? scans
  const refresh = () => {
    void mutate().catch(() => undefined)
  }
  function manualRefresh() {
    // Polling must not repeatedly fetch broken images with an unchanged URL.
    void mutate()
      .then(() => setCoverRetry(value => value + 1))
      .catch(() => undefined)
  }
  function show(next: Tab, scan?: AlbumScan) {
    setTab(next)
    setFilter(scan)
    setPage(1)
  }
  function scanStarted() {
    setStarting(false)
    toast.success('Đã thêm lượt quét vào hàng đợi')
    if (tab === 'scans' && page === 1) refresh()
    else show('scans')
  }
  return (
    <div className="space-y-5 text-gray-900">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold sm:text-3xl">Gợi ý phân loại</h1>
          <p className="mt-2 text-sm leading-6 text-gray-600">
            Duyệt thẻ và danh mục AI đề xuất sau khi xem ảnh bìa và 2 ảnh khác của mỗi bộ ảnh đã xuất bản. Nếu ảnh bìa
            chưa đủ rõ, hãy bấm tên bộ ảnh để xem thêm.
          </p>
        </div>
        <div className="flex items-stretch gap-2">
          <button
            onClick={manualRefresh}
            disabled={isValidating}
            className={secondary}
            aria-label="Làm mới"
            title="Làm mới"
          >
            <RefreshCw className={isValidating ? 'animate-spin' : ''} size={17} />
          </button>
          <button className={primary} disabled={!scans?.enabled} onClick={() => setStarting(true)}>
            <ScanSearch size={17} />
            Quét bộ ảnh cũ
          </button>
        </div>
      </header>
      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-red-50 p-4 text-sm text-red-800"
        >
          Không thể tải gợi ý phân loại.
          <button className={secondary} onClick={manualRefresh}>
            Thử lại
          </button>
        </div>
      )}
      {scans && !scans.enabled && (
        <p
          role="status"
          className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-900"
        >
          Quét AI đang tắt. Bạn vẫn có thể duyệt gợi ý đã lưu. Để quét thêm, hãy bật ALBUM_AI_ENABLED trên backend.
        </p>
      )}
      <div className="flex flex-wrap-reverse items-center justify-between gap-x-4 gap-y-2 border-b border-gray-200">
        <div className="flex gap-4 text-sm sm:gap-7">
          {(['reviews', 'scans'] as const).map(name => {
            const Icon = name === 'reviews' ? Sparkles : ListChecks
            const count = name === 'reviews' ? scans?.pendingCount : scans?.activeCount
            return (
              <button
                key={name}
                onClick={() => show(name)}
                aria-pressed={tab === name}
                className={`inline-flex items-center gap-1.5 border-b-2 py-3 font-semibold ${tab === name ? 'border-blue-600 text-blue-700' : 'border-transparent text-gray-600 hover:text-blue-700'}`}
              >
                <Icon className="hidden sm:block" size={17} />
                {name === 'reviews' ? 'Chờ duyệt' : 'Lượt quét'}
                {count !== undefined && count > 0 && (
                  <span
                    title={name === 'reviews' ? 'Gợi ý chờ duyệt' : 'Lượt quét chưa hoàn tất'}
                    className="rounded-full bg-blue-100 px-2 py-0.5 text-xs text-blue-800"
                  >
                    {count}
                  </span>
                )}
              </button>
            )
          })}
        </div>
        {scans?.enabled && (
          <p className="flex items-center gap-2 text-xs text-gray-600">
            <span className={`size-2 shrink-0 rounded-full ${scans.autoScan ? 'bg-emerald-500' : 'bg-gray-400'}`} />
            {scans.autoScan ? 'Tự quét khi tạo thẻ hoặc danh mục' : 'Chỉ quét thủ công'}
          </p>
        )}
      </div>
      {!data && !error && (
        <p role="status" className="py-12 text-center text-sm text-gray-600">
          Đang tải gợi ý…
        </p>
      )}
      {filter && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-blue-50 px-4 py-2 text-sm text-blue-900">
          <span className="wrap-anywhere">
            {filter.kind === 'tag' ? 'Thẻ' : 'Danh mục'} · <strong>{filter.label}</strong>
          </span>
          <button className="inline-flex items-center gap-1.5 py-1 font-medium" onClick={() => show('reviews')}>
            <X size={15} />
            Bỏ bộ lọc
          </button>
        </div>
      )}
      {reviews && scans && (
        <ReviewList
          key={filter?.id + '-' + page}
          items={reviews.items}
          coverRetry={coverRetry}
          active={scans.enabled && scans.activeCount > 0}
          onDecision={refresh}
        />
      )}
      {tab === 'scans' && scans && (
        <ScanList
          items={scans.items}
          enabled={scans.enabled}
          onFilter={job => show('reviews', job)}
          onRefresh={refresh}
        />
      )}
      {current && (page > 1 || current.total > current.pageSize) && (
        <div className="flex items-center justify-center gap-3 text-sm">
          <button className={secondary} aria-label="Trang trước" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            <ChevronLeft size={16} />
          </button>
          Trang {page} / {Math.max(page, Math.ceil(current.total / current.pageSize))}
          <button
            className={secondary}
            aria-label="Trang sau"
            disabled={page * current.pageSize >= current.total}
            onClick={() => setPage(page + 1)}
          >
            <ChevronRight size={16} />
          </button>
        </div>
      )}
      {starting && <ScanDialog close={() => setStarting(false)} started={scanStarted} />}
    </div>
  )
}

export default function SuggestionsPage() {
  return (
    <Suspense fallback={<p>Đang tải gợi ý…</p>}>
      <Suggestions />
    </Suspense>
  )
}
