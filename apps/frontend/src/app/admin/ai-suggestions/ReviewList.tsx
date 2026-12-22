import { useState } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { ArrowUpRight, Check, CheckCheck, Folder, ImageOff, Tag, X } from 'lucide-react'
import { toast } from 'sonner'
import { decideReviews, type AlbumReview, type ReviewAction } from '@/lib/api/album-suggestions'
import Dialog, { primary, secondary } from './Dialog'
import { getAdminErrorMessage } from '../error-message'

type Decision = { action: ReviewAction; items: AlbumReview[] }

function Cover({ review, retry }: { review: AlbumReview; retry: number }) {
  const [failedAt, setFailedAt] = useState<number>()
  if (!review.album.thumbnailUrl || failedAt === retry) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 text-sm text-gray-600">
        <ImageOff size={24} />
        {review.stale ? 'Gợi ý đã cũ' : 'Không tải được ảnh bìa'}
      </div>
    )
  }
  return (
    <Image
      unoptimized
      fill
      src={review.album.thumbnailUrl}
      alt={review.album.title}
      onError={() => setFailedAt(retry)}
      className="h-full w-full object-contain"
    />
  )
}

function ReviewCard({
  review,
  coverRetry,
  selected,
  toggle,
  decide
}: {
  review: AlbumReview
  coverRetry: number
  selected: boolean
  toggle: () => void
  decide: (decision: Decision) => void
}) {
  const { album, kind, label, score, stale, provider } = review
  const isTag = kind === 'tag'
  const LabelIcon = isTag ? Tag : Folder
  return (
    <article
      className={`flex min-w-0 flex-col overflow-hidden rounded-xl border bg-white shadow-sm ${selected ? 'border-blue-600 ring-1 ring-blue-600' : 'border-gray-200'}`}
    >
      <label className="relative block aspect-[3/2] cursor-pointer bg-gray-100">
        <Cover key={album.thumbnailUrl} review={review} retry={coverRetry} />
        <span className="absolute top-3 left-3 grid size-7 place-items-center rounded-lg bg-white shadow-sm">
          <input
            type="checkbox"
            aria-label={`Chọn ${album.title} cho ${label}`}
            checked={selected}
            onChange={toggle}
            className="size-4 cursor-pointer accent-blue-600"
          />
        </span>
        {!stale && (
          <span
            className="absolute top-3 right-3 rounded-full bg-gray-950/75 px-2.5 py-1 text-xs font-semibold text-white tabular-nums"
            title="Điểm phù hợp do AI đánh giá"
          >
            {Math.round(score * 100)}%
          </span>
        )}
      </label>
      <div className="flex flex-1 flex-col gap-3 p-4">
        <Link
          href={'/admin/albums/' + encodeURIComponent(album.slug)}
          target="_blank"
          rel="noopener noreferrer"
          className="flex min-w-0 items-center justify-between gap-2 font-semibold text-gray-900 hover:text-blue-700"
        >
          <span className="line-clamp-2 wrap-anywhere">{album.title}</span>
          <ArrowUpRight className="shrink-0 text-gray-400" size={17} />
        </Link>
        {stale ? (
          <p className="flex-1 text-sm text-amber-800">Bộ ảnh hoặc nhãn “{label}” đã thay đổi. Hãy bỏ qua gợi ý này.</p>
        ) : (
          <div className="flex flex-1 flex-wrap items-start justify-between gap-2">
            <span
              className={`inline-flex max-w-full items-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold wrap-anywhere ${isTag ? 'bg-blue-50 text-blue-800' : 'bg-violet-50 text-violet-800'}`}
            >
              <LabelIcon size={14} className="shrink-0" />
              <span>
                <span className="sr-only">{isTag ? 'Thẻ' : 'Danh mục'} </span>
                {label}
              </span>
            </span>
            <span className="py-1 text-xs text-gray-500">{provider === 'omniroute' ? 'Luna' : 'Clef Flash'}</span>
          </div>
        )}
        <div className="flex gap-2">
          <button className={secondary + ' flex-1'} onClick={() => decide({ action: 'dismiss', items: [review] })}>
            <X size={15} /> Bỏ qua
          </button>
          {!stale && (
            <button
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-blue-50 px-3 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-100"
              onClick={() => decide({ action: 'approve', items: [review] })}
            >
              <Check size={16} /> Duyệt
            </button>
          )}
        </div>
      </div>
    </article>
  )
}

export default function ReviewList({
  items,
  coverRetry,
  onDecision,
  active
}: {
  items: AlbumReview[]
  coverRetry: number
  onDecision: () => void
  active: boolean
}) {
  const [selected, setSelected] = useState<string[]>([])
  const [decision, setDecision] = useState<Decision | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const chosen = items.filter(r => selected.includes(r.id))
  const approvable = chosen.filter(r => !r.stale)
  const approving = decision?.action === 'approve'

  function close() {
    setDecision(null)
    setError('')
  }

  async function submit() {
    if (!decision || busy) return
    setBusy(true)
    setError('')
    try {
      const result = await decideReviews(
        decision.action,
        decision.items.map(row => row.id)
      )
      const note = result.skipped ? `${result.skipped} gợi ý đã thay đổi hoặc đã được xử lý.` : undefined
      if (result.approved || result.dismissed) {
        toast.success(approving ? `Đã duyệt ${result.approved} gợi ý` : `Đã bỏ qua ${result.dismissed} gợi ý`, {
          description: note
        })
      } else if (note) toast.info(note)
      setSelected([])
      close()
      onDecision()
    } catch (error) {
      setError(getAdminErrorMessage(error, 'Chưa thể lưu kết quả. Vui lòng thử lại.'))
    } finally {
      setBusy(false)
    }
  }

  if (!items.length && !decision)
    return (
      <div className="rounded-xl border border-dashed border-gray-300 bg-white px-5 py-16 text-center">
        <CheckCheck size={32} className="mx-auto mb-3 text-emerald-600" />
        <h2 className="font-semibold text-gray-900">Không có gợi ý chờ duyệt</h2>
        <p className="mt-1 text-sm text-gray-500">
          {active ? 'Đang quét bộ ảnh. Gợi ý mới sẽ tự hiện ở đây.' : 'Gợi ý từ các lượt quét sẽ xuất hiện tại đây.'}
        </p>
      </div>
    )

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <label className="flex cursor-pointer items-center gap-2.5 font-medium text-gray-700">
          <input
            type="checkbox"
            className="size-4 accent-blue-600"
            checked={items.length > 0 && chosen.length === items.length}
            onChange={event => setSelected(event.target.checked ? items.map(item => item.id) : [])}
          />
          Chọn cả trang
        </label>
        {chosen.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            <button className={secondary} onClick={() => setDecision({ action: 'dismiss', items: chosen })}>
              Bỏ qua ({chosen.length})
            </button>
            {approvable.length > 0 && (
              <button className={primary} onClick={() => setDecision({ action: 'approve', items: approvable })}>
                Duyệt {approvable.length} gợi ý
              </button>
            )}
          </div>
        ) : (
          <span className="text-xs text-gray-500">Chỉ hiện gợi ý có điểm phù hợp từ 80%</span>
        )}
      </div>
      <div className="grid gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {items.map(item => (
          <ReviewCard
            key={item.id}
            review={item}
            coverRetry={coverRetry}
            selected={selected.includes(item.id)}
            toggle={() =>
              setSelected(ids => (ids.includes(item.id) ? ids.filter(id => id !== item.id) : [...ids, item.id]))
            }
            decide={setDecision}
          />
        ))}
      </div>
      {decision && (
        <Dialog busy={busy} close={close} title={`${approving ? 'Duyệt' : 'Bỏ qua'} ${decision.items.length} gợi ý?`}>
          <p className="text-sm leading-6 text-gray-600">
            {approving
              ? 'Các nhãn sau sẽ được thêm vào bộ ảnh đã xuất bản. Những nhãn hiện có vẫn được giữ.'
              : 'Các gợi ý này sẽ được xóa khỏi danh sách chờ. Bộ ảnh vẫn giữ nguyên.'}
          </p>
          <ul className="my-4 max-h-60 divide-y divide-gray-100 overflow-auto rounded-lg border border-gray-200 px-3 text-sm">
            {decision.items.map(({ id, kind, label, album }) => (
              <li key={id} className="flex flex-wrap items-center justify-between gap-1 py-3 wrap-anywhere">
                <span>{album.title}</span>
                <span className="font-medium text-blue-700">
                  {kind === 'tag' ? 'Thẻ' : 'Danh mục'} · {label}
                </span>
              </li>
            ))}
          </ul>
          {error && (
            <p role="alert" className="mb-3 text-sm text-red-700">
              {error}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <button className={secondary} disabled={busy} onClick={close}>
              Hủy
            </button>
            <button className={primary} disabled={busy} onClick={submit}>
              {busy ? 'Đang lưu…' : approving ? 'Xác nhận duyệt' : 'Xác nhận bỏ qua'}
            </button>
          </div>
        </Dialog>
      )}
    </div>
  )
}
