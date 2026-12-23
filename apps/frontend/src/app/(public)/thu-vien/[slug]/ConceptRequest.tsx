'use client'

import { useState } from 'react'
import { SiZalo } from 'react-icons/si'
import { businessProfile } from '@/config/business'
import { useLocalization } from '@/lib/i18n/client'
import { absoluteUrl } from '@/lib/seo'

// Browsers inside other apps often refuse navigator.clipboard, but still allow
// this older way. It also finishes before the Zalo tab takes the focus.
function copyNow(text: string) {
  const field = document.createElement('textarea')
  field.value = text
  field.readOnly = true
  field.style.position = 'fixed'
  field.style.opacity = '0'
  document.body.append(field)
  field.select()
  field.setSelectionRange(0, text.length)
  try {
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    field.remove()
  }
}

/** Zalo links cannot carry a message, so copy one that names the album. */
export default function ConceptRequest({ title, slug, className = '' }: { title: string; slug: string; className?: string }) {
  const { t } = useLocalization()
  const [copied, setCopied] = useState<boolean>()
  const message = t('Chào NDTStudio, tôi muốn chụp concept “{title}”: {url}', {
    title: title.trim(),
    url: absoluteUrl('/thu-vien/' + encodeURIComponent(slug))
  })

  function copy() {
    if (copyNow(message)) {
      setCopied(true)
      return
    }
    // If this fails too, the text stays visible to copy by hand.
    const writing = navigator.clipboard?.writeText(message) ?? Promise.reject(new Error('No clipboard'))
    writing.then(
      () => setCopied(true),
      () => setCopied(false)
    )
  }

  return (
    <div className={className}>
      <a
        href={businessProfile.zaloUrl}
        target="_blank"
        rel="noopener noreferrer"
        onClick={copy}
        className="inline-flex min-h-12 w-full items-center justify-center gap-2.5 rounded-full bg-neutral-900 px-6 py-3 text-center font-semibold text-white transition-colors hover:bg-neutral-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900 sm:w-auto dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200 dark:focus-visible:outline-white"
      >
        <span aria-hidden className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-[#0068ff] text-white">
          <SiZalo size={22} />
        </span>
        {t('Tôi muốn chụp concept này')}
      </a>
      <div role="status" className="mt-2 text-sm text-neutral-600 dark:text-neutral-300">
        {copied === undefined ? (
          t('Mở Zalo và chép sẵn tin nhắn có tên bộ ảnh.')
        ) : (
          <>
            {copied
              ? t('Đã chép tin nhắn. Hãy dán vào Zalo để gửi:')
              : t('Chưa chép được tin nhắn. Hãy chép dòng này và gửi qua Zalo:')}
            <span className="mt-1 block rounded-lg bg-neutral-100 p-3 text-left text-neutral-900 select-all wrap-anywhere dark:bg-neutral-900 dark:text-neutral-100">
              {message}
            </span>
          </>
        )}
      </div>
    </div>
  )
}
