import { useRef, useState } from 'react'
import { Sparkles } from 'lucide-react'
import { draftLabelMeaning, getLabelGuidance, type LabelKind } from '@/lib/api/album-suggestions'

type Guidance = { aiMeaning: string; excludedTagIds: string[] }
type Status = 'ready' | 'loading' | 'failed'
type Draft = { status: 'idle' | 'writing' | 'failed' } | { status: 'done'; previous: string; covers: number }
const empty: Guidance = { aiMeaning: '', excludedTagIds: [] }

export function useAiGuidance(kind: LabelKind) {
  const [value, setValue] = useState(empty)
  const [status, setStatus] = useState<Status>('ready')
  const [labelId, setLabelId] = useState<string>()
  const [draft, setDraft] = useState<Draft>({ status: 'idle' })
  const request = useRef(0)

  async function load(id?: string) {
    const current = ++request.current
    setValue(empty)
    setLabelId(id)
    setDraft({ status: 'idle' })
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

  // Only fills in the form. The admin reads the text and then saves it.
  async function writeDraft(name: string) {
    const current = request.current
    const previous = value.aiMeaning
    setDraft({ status: 'writing' })
    try {
      const { meaning, covers } = await draftLabelMeaning(kind, name.trim(), labelId)
      if (current !== request.current) return
      setValue(latest => ({ ...latest, aiMeaning: meaning }))
      setDraft({ status: 'done', previous, covers })
    } catch {
      if (current === request.current) setDraft({ status: 'failed' })
    }
  }

  function editMeaning(aiMeaning: string) {
    setValue({ ...value, aiMeaning })
    // Undoing now would also throw away what the admin typed.
    setDraft({ status: 'idle' })
  }

  function undoDraft() {
    if (draft.status !== 'done') return
    setValue({ ...value, aiMeaning: draft.previous })
    setDraft({ status: 'idle' })
  }

  // Never overwrite saved guidance that this form could not show. A new label
  // has nothing to clear, so leave out what was not filled in.
  const payload: Partial<Guidance> =
    status !== 'ready'
      ? {}
      : {
          ...((labelId || value.aiMeaning) && { aiMeaning: value.aiMeaning }),
          ...(kind === 'tag' && (labelId || value.excludedTagIds.length > 0) && { excludedTagIds: value.excludedTagIds })
        }
  return { value, setValue, status, load, payload, draft, writeDraft, editMeaning, undoDraft }
}

export default function AiGuidanceFields({
  guidance: { value, setValue, status, draft, writeDraft, editMeaning, undoDraft },
  name,
  otherTags
}: {
  guidance: ReturnType<typeof useAiGuidance>
  name: string
  otherTags?: { id: string; name: string }[]
}) {
  const disabled = status !== 'ready'
  const writing = draft.status === 'writing'
  function toggle(id: string) {
    const { excludedTagIds: ids } = value
    setValue({ ...value, excludedTagIds: ids.includes(id) ? ids.filter(other => other !== id) : [...ids, id] })
  }
  return (
    <div className="space-y-4 rounded-lg border border-gray-200 bg-gray-50 p-4">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor="ai-meaning" className="text-sm font-medium text-gray-700">
            Giải thích cho AI
          </label>
          <button
            type="button"
            onClick={() => void writeDraft(name)}
            disabled={disabled || writing || !name.trim()}
            title={name.trim() ? undefined : 'Hãy nhập tên trước'}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-50 px-3 py-1.5 text-sm font-semibold text-blue-700 hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Sparkles size={15} aria-hidden />
            {writing ? 'AI đang viết…' : value.aiMeaning ? 'AI viết lại' : 'AI viết giúp'}
          </button>
        </div>
        <textarea
          id="ai-meaning"
          value={value.aiMeaning}
          onChange={e => editMeaning(e.target.value)}
          disabled={disabled || writing}
          maxLength={500}
          rows={4}
          placeholder="Ví dụ: Chụp trong phòng studio, phông nền dựng trong nhà; không phải ngoài trời"
          className="mt-2 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-200 focus:outline-none disabled:bg-gray-100"
        />
        <div role="status" className="mt-1 text-xs text-gray-500">
          {draft.status === 'done' ? (
            <>
              {draft.covers > 0
                ? `AI viết dựa trên ảnh bìa của ${draft.covers} bộ đã gắn nhãn này.`
                : 'AI chỉ dựa vào tên, vì chưa có bộ ảnh nào gắn nhãn này.'}{' '}
              Hãy đọc lại và sửa nếu cần trước khi lưu.{' '}
              <button type="button" onClick={undoDraft} className="font-semibold text-blue-700 hover:underline">
                Hoàn tác
              </button>
            </>
          ) : draft.status === 'failed' ? (
            <span className="text-red-700">AI chưa viết được. Hãy thử lại sau ít phút hoặc tự nhập.</span>
          ) : (
            'Nói rõ ảnh thế nào thì đúng và thế nào thì không. Khách không thấy phần này.'
          )}
        </div>
      </div>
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
