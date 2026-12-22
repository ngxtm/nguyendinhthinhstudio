import { useRef, useState } from 'react'
import { getLabelGuidance, type LabelKind } from '@/lib/api/album-suggestions'

type Guidance = { aiMeaning: string; excludedTagIds: string[] }
type Status = 'ready' | 'loading' | 'failed'
const empty: Guidance = { aiMeaning: '', excludedTagIds: [] }

export function useAiGuidance(kind: LabelKind) {
  const [value, setValue] = useState(empty)
  const [status, setStatus] = useState<Status>('ready')
  const [saved, setSaved] = useState(false)
  const request = useRef(0)

  async function load(id?: string) {
    const current = ++request.current
    setValue(empty)
    setSaved(!!id)
    setStatus(id ? 'loading' : 'ready')
    if (!id) return
    try {
      const { meaning, excludedTagIds = [] } = await getLabelGuidance(kind, id)
      // Another label may have been opened while this one was loading.
      if (current !== request.current) return
      setValue({ aiMeaning: meaning, excludedTagIds })
      setStatus('ready')
    } catch {
      if (current === request.current) setStatus('failed')
    }
  }

  // Never overwrite saved guidance that this form could not show. A new label
  // has nothing to clear, so leave out what was not filled in.
  const payload: Partial<Guidance> =
    status !== 'ready'
      ? {}
      : {
          ...((saved || value.aiMeaning) && { aiMeaning: value.aiMeaning }),
          ...(kind === 'tag' && (saved || value.excludedTagIds.length > 0) && { excludedTagIds: value.excludedTagIds })
        }
  return { value, setValue, status, load, payload }
}

export default function AiGuidanceFields({
  guidance: { value, setValue, status },
  otherTags
}: {
  guidance: ReturnType<typeof useAiGuidance>
  otherTags?: { id: string; name: string }[]
}) {
  const disabled = status !== 'ready'
  function toggle(id: string) {
    const { excludedTagIds: ids } = value
    setValue({ ...value, excludedTagIds: ids.includes(id) ? ids.filter(other => other !== id) : [...ids, id] })
  }
  return (
    <div className="space-y-4 rounded-lg border border-gray-200 bg-gray-50 p-4">
      <label className="block text-sm font-medium text-gray-700">
        Giải thích cho AI
        <textarea
          value={value.aiMeaning}
          onChange={e => setValue({ ...value, aiMeaning: e.target.value })}
          disabled={disabled}
          maxLength={500}
          rows={3}
          placeholder="Ví dụ: Chụp trong phòng studio, phông nền dựng trong nhà; không phải ngoài trời"
          className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 font-normal focus:border-blue-500 focus:ring-2 focus:ring-blue-200 focus:outline-none disabled:bg-gray-100"
        />
      </label>
      <p className="!mt-1 text-xs text-gray-500">
        Nói rõ ảnh thế nào thì đúng và thế nào thì không. Khách không thấy phần này.
      </p>
      {otherTags && otherTags.length > 0 && (
        <fieldset disabled={disabled}>
          <legend className="text-sm font-medium text-gray-700">Không đi cùng thẻ</legend>
          <p className="mt-1 text-xs text-gray-500">Bộ ảnh đã có một trong các thẻ này sẽ không được AI gợi ý thẻ đang sửa.</p>
          <div className="mt-2 flex max-h-32 flex-wrap gap-2 overflow-y-auto">
            {otherTags.map(({ id, name }) => (
              <label
                key={id}
                className="flex cursor-pointer items-center gap-1.5 rounded-full border border-gray-300 bg-white px-3 py-1 text-sm has-checked:border-blue-600 has-checked:bg-blue-50 has-checked:text-blue-800"
              >
                <input type="checkbox" checked={value.excludedTagIds.includes(id)} onChange={() => toggle(id)} />
                {name}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {status === 'loading' && <p className="text-xs text-gray-500">Đang tải phần giải thích…</p>}
      {status === 'failed' && (
        <p role="alert" className="text-xs text-red-700">
          Không tải được phần giải thích cho AI. Bạn vẫn lưu được các ô khác; phần này giữ nguyên.
        </p>
      )}
    </div>
  )
}
