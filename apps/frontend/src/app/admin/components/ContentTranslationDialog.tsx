'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from '@headlessui/react'
import { Languages } from 'lucide-react'
import type { ContentTranslation, TranslatableResource, TranslationLocale } from '@ndt/types'
import localization from '@ndt/types/public-localization.json'
import { getContentTranslations, saveContentTranslation, type ContentTranslations } from '@/lib/api/content-translations'
import { localeDetails, translationLocales } from '@/lib/i18n/locale'

type Props = {
  resource: TranslatableResource
  id: string
  source: Readonly<Record<string, string | null | undefined>>
}

const fieldLabels: Record<string, string> = {
  title: 'Tiêu đề',
  name: 'Tên',
  description: 'Mô tả',
  metaTitle: 'Tiêu đề SEO',
  metaDescription: 'Mô tả SEO',
  altText: 'Mô tả thay thế cho ảnh'
}

export function ContentTranslationDialog({ resource, id, source, onClose }: Props & { onClose: () => void }) {
  const [locale, setLocale] = useState<TranslationLocale>('en')
  const [translations, setTranslations] = useState<ContentTranslations | null>(null)
  const [drafts, setDrafts] = useState<ContentTranslations>({})
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{ text: string; error?: true }>()
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void getContentTranslations(resource, id, controller.signal)
      .then(result => {
        if (!controller.signal.aborted) setTranslations(result)
      })
      .catch(() => {
        if (!controller.signal.aborted) setMessage({ text: 'Không tải được bản dịch.', error: true })
      })
    return () => controller.abort()
  }, [resource, id, attempt])

  const patch = drafts[locale] ?? {}
  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!translations || saving || !Object.keys(patch).length) return
    setSaving(true)
    setMessage(undefined)
    try {
      const saved = await saveContentTranslation(resource, id, locale, patch)
      setTranslations(current => ({ ...current, [locale]: saved }))
      setDrafts(current => ({ ...current, [locale]: {} }))
      setMessage({ text: 'Đã lưu bản dịch.' })
    } catch {
      setMessage({ text: 'Không lưu được bản dịch. Vui lòng thử lại.', error: true })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open onClose={() => { if (!saving) onClose() }} className="relative z-[110]">
      <DialogBackdrop className="fixed inset-0 bg-black/40" />
      <div className="fixed inset-0 overflow-y-auto">
        <div className="flex min-h-full items-center justify-center p-4">
          <DialogPanel className="w-full max-w-xl rounded-xl bg-white p-5 text-gray-900 shadow-xl sm:p-6">
            <DialogTitle className="text-lg font-semibold">Bản dịch</DialogTitle>
            <p className="mt-1 text-sm text-gray-600">Ô trống sẽ hiển thị nội dung tiếng Việt trên website.</p>
            <form onSubmit={handleSubmit} className="mt-4 space-y-4">
              <label className="block space-y-1 text-sm font-medium">
                <span>Ngôn ngữ</span>
                <select
                  value={locale}
                  disabled={saving}
                  onChange={event => {
                    const selected = translationLocales.find(option => option === event.target.value)
                    if (selected) setLocale(selected)
                    setMessage(undefined)
                  }}
                  className="block w-full rounded-lg border border-gray-300 px-3 py-2"
                >
                  {translationLocales.map(option => (
                    <option key={option} value={option} lang={option}>{localeDetails[option].name}</option>
                  ))}
                </select>
              </label>
              {translations ? (
                <fieldset disabled={saving} className="space-y-3">
                  {localization.fields[resource].map(field => (
                    <label key={field} className="block space-y-1 text-sm">
                      <span className="font-medium">{fieldLabels[field]}</span>
                      {source[field] && <span className="block text-gray-500" lang="vi">{source[field]}</span>}
                      <textarea
                        lang={locale}
                        rows={field.toLowerCase().includes('description') ? 3 : 2}
                        maxLength={20_000}
                        value={Object.hasOwn(patch, field) ? patch[field] ?? '' : translations[locale]?.[field] ?? ''}
                        onChange={event => {
                          const value = event.target.value
                          setDrafts(current => ({ ...current, [locale]: { ...current[locale], [field]: value } }))
                        }}
                        className="block w-full rounded-lg border border-gray-300 px-3 py-2"
                      />
                    </label>
                  ))}
                </fieldset>
              ) : !message ? (
                <p role="status" className="text-sm text-gray-600">Đang tải bản dịch…</p>
              ) : (
                <button type="button" onClick={() => { setMessage(undefined); setAttempt(value => value + 1) }} className="text-sm text-blue-700 underline">
                  Tải lại
                </button>
              )}
              {message && <p role={message.error ? 'alert' : 'status'} className={message.error ? 'text-sm text-red-700' : 'text-sm text-green-700'}>{message.text}</p>}
              <div className="flex justify-end gap-2">
                <button type="button" onClick={onClose} disabled={saving} className="rounded-lg border border-gray-300 px-4 py-2 text-sm">
                  Đóng
                </button>
                <button type="submit" disabled={saving || !translations || !Object.keys(patch).length} className="rounded-lg bg-blue-600 px-4 py-2 text-sm text-white disabled:opacity-50">
                  {saving ? 'Đang lưu…' : 'Lưu bản dịch'}
                </button>
              </div>
            </form>
          </DialogPanel>
        </div>
      </div>
    </Dialog>
  )
}

export default function ContentTranslationButton({ iconOnly, ...props }: Props & { iconOnly?: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        title="Bản dịch"
        aria-label={iconOnly ? 'Bản dịch' : undefined}
        onClick={() => setOpen(true)}
        className={iconOnly ? 'rounded p-2 text-gray-600 hover:bg-gray-100' : 'inline-flex items-center gap-2 rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50'}
      >
        <Languages size={16} aria-hidden="true" />
        {!iconOnly && 'Bản dịch'}
      </button>
      {open && <ContentTranslationDialog {...props} onClose={() => setOpen(false)} />}
    </>
  )
}
