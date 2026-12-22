import { useState } from 'react'
import { ArrowRight, Folder, ListChecks, Pause, Play, RotateCw, Tag } from 'lucide-react'
import { toast } from 'sonner'
import { controlScan, type AlbumScan } from '@/lib/api/album-suggestions'
import { secondary } from './Dialog'

const statuses = {
  queued: ['Đang chờ', 'bg-gray-100 text-gray-700'],
  running: ['Đang quét', 'bg-blue-50 text-blue-700'],
  paused: ['Tạm dừng', 'bg-amber-50 text-amber-800'],
  failed: ['Cần xử lý', 'bg-red-50 text-red-700'],
  completed: ['Hoàn tất', 'bg-emerald-50 text-emerald-700']
}

const failures: Record<string, string> = {
  quota: 'AI đã hết hạn mức. Thử lại khi có hạn mức mới.',
  configuration: 'Hãy kiểm tra cấu hình kết nối AI trước khi thử lại.',
  rejected: 'Nhà cung cấp từ chối yêu cầu. Hãy kiểm tra khóa API và quyền truy cập trước khi thử lại.',
  provider: 'Chưa kết nối được với AI.',
  label_changed: 'Thông tin nhãn đã thay đổi. Thử lại để quét tiếp từ bộ ảnh đang xử lý.',
  busy: 'Hệ thống đang xử lý các bộ ảnh khác.',
  cover: 'Chưa tải được ảnh bìa.'
}
const date = new Intl.DateTimeFormat('vi-VN', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit'
})

export default function ScanList({
  items,
  enabled,
  onFilter,
  onRefresh
}: {
  items: AlbumScan[]
  enabled: boolean
  onFilter: (scan: AlbumScan) => void
  onRefresh: () => void
}) {
  const [busy, setBusy] = useState<string | null>(null)
  async function control(id: string, action: 'pause' | 'resume') {
    if (busy) return
    setBusy(id)
    try {
      await controlScan(id, action)
      toast.success(action === 'pause' ? 'Đã tạm dừng lượt quét' : 'Đã đưa lượt quét trở lại hàng đợi')
    } catch {
      toast.error('Không đổi được trạng thái. Hãy kiểm tra lại lượt quét.')
    } finally {
      onRefresh()
      setBusy(null)
    }
  }

  if (!items.length)
    return (
      <div className="rounded-xl border border-dashed border-gray-300 bg-white py-16 text-center">
        <ListChecks className="mx-auto mb-3 text-gray-400" size={32} />
        <h2 className="font-semibold">Chưa có lượt quét nào</h2>
        {enabled && (
          <p className="mt-1 text-sm text-gray-600">Chọn “Quét bộ ảnh cũ” để bắt đầu với một thẻ hoặc danh mục.</p>
        )}
      </div>
    )

  return (
    <ul className="divide-y divide-gray-200 rounded-xl border border-gray-200 bg-white shadow-sm">
      {items.map(job => {
        const active = job.status === 'running' || job.status === 'queued'
        const outdated = job.renamed || job.meaningChanged
        const retry = job.status === 'failed'
        const ActionIcon = active ? Pause : retry ? RotateCw : Play
        const Icon = job.kind === 'tag' ? Tag : Folder
        const [title, style] = statuses[job.status]
        return (
          <li
            key={job.id}
            className="grid gap-4 p-4 sm:p-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] md:items-center xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_auto]"
          >
            <div className="flex items-start gap-3">
              <span className="mt-0.5 rounded-lg bg-gray-100 p-2 text-gray-600">
                <Icon size={18} />
              </span>
              <div className="min-w-0">
                <h3 className="font-semibold wrap-anywhere">{job.label}</h3>
                <p className="mt-1 text-xs text-gray-500">
                  {job.kind === 'tag' ? 'Thẻ' : 'Danh mục'} · {date.format(new Date(job.createdAt))}
                </p>
              </div>
            </div>
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className={`rounded-full px-2.5 py-1 font-medium ${style}`}>{title}</span>
                <span className="text-gray-600 tabular-nums">
                  {job.total === null ? 'Chưa bắt đầu' : `${job.processed} / ${job.total} bộ ảnh`}
                </span>
              </div>
              <div
                role="progressbar"
                aria-label={'Tiến độ quét ' + job.label}
                aria-valuenow={job.processed}
                aria-valuemax={Math.max(job.total ?? 0, job.processed, 1)}
                className="mt-2 h-1.5 overflow-hidden rounded-full bg-gray-100"
              >
                <div
                  className={`h-full rounded-full ${job.status === 'completed' ? 'bg-emerald-500' : 'bg-blue-600'}`}
                  style={{
                    width:
                      job.status === 'completed'
                        ? '100%'
                        : Math.min(100, (job.processed / (job.total || 1)) * 100) + '%'
                  }}
                />
              </div>
              {job.skipped > 0 && (
                <p className="mt-2 text-xs text-gray-500">
                  Đã bỏ qua {job.skipped} bộ ảnh do thay đổi dữ liệu, lỗi tải ảnh bìa hoặc AI từ chối nội dung.
                </p>
              )}
              {outdated ? (
                <p className="mt-2 text-xs text-amber-800">
                  {job.renamed ? 'Nhãn đã đổi tên.' : 'Phần giải thích cho AI đã đổi.'} Hãy tạo lượt quét mới.
                </p>
              ) : (
                job.lastError && (
                  <p className="mt-2 text-xs leading-5 text-amber-800">
                    {failures[job.lastError] || 'Lượt quét bị gián đoạn.'} {active && 'Hệ thống sẽ tự thử lại.'}
                  </p>
                )
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 md:col-span-2 xl:col-span-1 xl:min-w-56 xl:justify-end">
              <button
                aria-label={'Xem gợi ý cho ' + job.label}
                disabled={!job.pendingCount}
                onClick={() => onFilter(job)}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-2 text-sm font-medium text-blue-700 hover:bg-blue-50 disabled:text-gray-500 disabled:hover:bg-transparent"
              >
                {job.pendingCount} gợi ý {job.pendingCount > 0 && <ArrowRight size={15} />}
              </button>
              {job.status !== 'completed' && !outdated && (
                <button
                  className={secondary}
                  disabled={!!busy || (!enabled && !active)}
                  onClick={() => void control(job.id, active ? 'pause' : 'resume')}
                >
                  <ActionIcon size={15} />
                  {active ? 'Tạm dừng' : retry ? 'Thử lại' : 'Tiếp tục'}
                </button>
              )}
            </div>
          </li>
        )
      })}
    </ul>
  )
}
