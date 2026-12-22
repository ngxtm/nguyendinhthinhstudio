import { useState } from 'react'
import { Folder, ScanSearch, Tag } from 'lucide-react'
import useSWR from 'swr'
import { ApiError } from '@/lib/api/client'
import { getCategories } from '@/lib/api/categories'
import { getTags } from '@/lib/api/tags'
import { scanSize, startScan, type LabelKind } from '@/lib/api/album-suggestions'
import Dialog, { primary, secondary } from './Dialog'

export default function ScanDialog({ close, started }: { close: () => void; started: () => void }) {
  const [kind, setKind] = useState<LabelKind>('tag')
  const [labelId, setLabelId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const {
    data: labels,
    error: loadError,
    mutate: reloadLabels
  } = useSWR(
    ['scan-labels', kind],
    async () => {
      const choices = kind === 'tag' ? await getTags(true) : await getCategories(true)
      return choices.map(({ id, name }) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'vi'))
    },
    { shouldRetryOnError: false }
  )
  const {
    data: count,
    error: countError,
    mutate: recount
  } = useSWR(labelId ? ['scan-size', kind, labelId] : null, () => scanSize(kind, labelId), {
    shouldRetryOnError: false
  })
  const prompt = kind === 'tag' ? 'Chọn thẻ' : 'Chọn danh mục'
  async function submit() {
    if (!labelId || !count || busy) return
    setBusy(true)
    setError('')
    try {
      await startScan(kind, labelId)
      started()
    } catch (reason) {
      setError(
        reason instanceof ApiError && reason.status === 409
          ? 'Nhãn này đã có lượt quét hoặc còn gợi ý chờ duyệt. Hãy xem mục Lượt quét.'
          : 'Chưa thể bắt đầu quét. Hãy làm mới và thử lại.'
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog title="Quét bộ ảnh cũ" busy={busy} close={close}>
      <p className="text-sm leading-6 text-gray-600">
        Chọn một thẻ hoặc danh mục. AI xem ảnh bìa và 2 ảnh khác của mỗi bộ ảnh đã xuất bản và chưa có nhãn này.
      </p>
      <div className="my-4 grid grid-cols-2 gap-1 rounded-lg bg-gray-100 p-1">
        {(['tag', 'category'] as const).map(value => {
          const Icon = value === 'tag' ? Tag : Folder
          return (
            <button
              key={value}
              disabled={busy}
              aria-pressed={kind === value}
              onClick={() => {
                setKind(value)
                setLabelId('')
                setError('')
              }}
              className={`inline-flex items-center justify-center gap-2 rounded-md p-2 text-sm font-medium ${kind === value ? 'bg-white text-blue-700 shadow-sm' : 'text-gray-600'}`}
            >
              <Icon size={16} />
              {value === 'tag' ? 'Thẻ' : 'Danh mục'}
            </button>
          )
        })}
      </div>
      <label className="block text-sm font-medium" htmlFor="scan-label">
        {prompt}
      </label>
      <select
        id="scan-label"
        disabled={busy || !labels?.length}
        value={labelId}
        onChange={e => {
          setLabelId(e.target.value)
          setError('')
        }}
        className="mt-2 w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-sm focus:ring-2 focus:ring-blue-300"
      >
        <option value="">{!labels ? 'Đang tải…' : labels.length ? prompt : 'Chưa có nhãn phù hợp'}</option>
        {labels?.map(label => (
          <option key={label.id} value={label.id}>
            {label.name}
          </option>
        ))}
      </select>
      {loadError || countError ? (
        <p role="alert" className="mt-3 text-sm text-red-700">
          Không thể tải dữ liệu.{' '}
          <button className="underline" onClick={() => void (loadError ? reloadLabels() : recount())}>
            Thử lại
          </button>
        </p>
      ) : (
        labelId && (
          <p role="status" className="mt-4 rounded-lg bg-blue-50 p-3 text-sm leading-6 text-blue-900">
            {count === undefined ? (
              'Đang đếm bộ ảnh…'
            ) : count === 0 ? (
              'Không có bộ ảnh nào cần quét.'
            ) : (
              <>
                Dự kiến quét <strong>{count} bộ ảnh</strong>. Lượt quét vẫn chạy khi đóng trang. Bạn sẽ duyệt từng gợi ý
                trước khi gắn nhãn.
              </>
            )}
          </p>
        )
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm text-red-700">
          {error}
        </p>
      )}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button onClick={close} className={secondary} disabled={busy}>
          Hủy
        </button>
        <button onClick={submit} className={primary} disabled={!count || !!loadError || !!countError || busy}>
          <ScanSearch size={16} />
          {busy ? 'Đang tạo…' : 'Bắt đầu quét'}
        </button>
      </div>
    </Dialog>
  )
}
