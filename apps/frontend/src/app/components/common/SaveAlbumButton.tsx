'use client'

import { useEffect, useState } from 'react'
import { Heart } from 'lucide-react'
import { useLocalization } from '@/lib/i18n/client'
import { toggleSavedAlbum, useSavedAlbums } from '@/lib/saved-albums'

/** A heart over a photo, or with `labelled`, a button that says what it does. */
export default function SaveAlbumButton({
  albumId,
  title,
  labelled = false,
  className = ''
}: {
  albumId: string
  title: string
  labelled?: boolean
  className?: string
}) {
  const { t } = useLocalization()
  const saved = useSavedAlbums()?.includes(albumId) ?? false
  const [problem, setProblem] = useState<'full' | 'refused'>()

  useEffect(() => {
    if (!problem) return
    const timer = setTimeout(() => setProblem(undefined), 5000)
    return () => clearTimeout(timer)
  }, [problem])

  function toggle() {
    const result = toggleSavedAlbum(albumId)
    setProblem(result === 'done' ? undefined : result)
  }

  return (
    <div className={className}>
      <button
        type="button"
        aria-pressed={saved}
        aria-label={labelled ? undefined : t('Lưu bộ ảnh {0}', { 0: title })}
        onClick={toggle}
        className={
          labelled
            ? 'inline-flex min-h-11 items-center gap-2 rounded-full border border-neutral-300 px-5 text-sm font-medium text-neutral-800 transition-colors hover:border-neutral-900 dark:border-neutral-700 dark:text-neutral-200 dark:hover:border-neutral-300'
            : 'flex size-8 !min-h-0 !min-w-0 items-center justify-center rounded-full bg-black/50 p-0 text-white focus-visible:outline-2 focus-visible:outline-offset-2 md:size-9'
        }
      >
        <Heart aria-hidden className={`size-4 md:size-5 ${saved ? 'fill-rose-500 text-rose-500' : ''}`} />
        {labelled && (saved ? t('Đã lưu') : t('Lưu bộ ảnh'))}
      </button>
      <span role="status">
        {problem && (
          <span
            className={`mt-1 block rounded-lg bg-neutral-900 px-3 py-2 text-xs text-white ${labelled ? '' : 'absolute right-0 w-32 !max-w-none'}`}
          >
            {problem === 'full'
              ? t('Đã lưu đủ 50 bộ. Hãy bỏ lưu bớt để thêm.')
              : t('Trình duyệt này không cho lưu.')}
          </span>
        )}
      </span>
    </div>
  )
}
