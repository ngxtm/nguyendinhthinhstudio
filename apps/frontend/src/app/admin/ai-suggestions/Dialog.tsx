import { useEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'

export const primary =
  'inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50'
export const secondary =
  'inline-flex items-center justify-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50'

export default function Dialog({
  title,
  busy,
  close,
  children
}: {
  title: string
  busy: boolean
  close: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const node = ref.current!
    node.showModal()
    return () => node.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={event => {
        event.preventDefault()
        if (!busy) close()
      }}
      className="m-auto max-h-[90dvh] w-[min(30rem,calc(100%-2rem))] overflow-auto rounded-2xl bg-white p-5 text-gray-900 shadow-xl backdrop:bg-gray-950/45 sm:p-6"
    >
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">{title}</h2>
        <button
          type="button"
          disabled={busy}
          aria-label="Đóng"
          onClick={close}
          className="grid size-8 shrink-0 place-items-center rounded-full text-gray-500 hover:bg-gray-100"
        >
          <X size={18} />
        </button>
      </div>
      {children}
    </dialog>
  )
}
