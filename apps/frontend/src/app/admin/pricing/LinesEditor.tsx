'use client'

import { ArrowDown, ArrowUp, Check, Plus, Trash2, X } from 'lucide-react'
import type { PricingFeature, TranslationLocale } from '@ndt/types'
import { localeDetails, translationLocales } from '@/lib/i18n/locale'
import type { Messages } from '@/lib/i18n/messages'

export const MAX_CONTENT_LINES = 20
export const MAX_CONTENT_LINE_LENGTH = 200

/** Non-blank translations only, so an empty field and a missing key compare equal. */
function filledTranslations(line: PricingFeature): [string, string][] {
  return translationLocales.flatMap(locale => {
    const text = line.translations?.[locale]?.trim()
    return text ? [[locale, text]] : []
  })
}

function translatedCount(line: PricingFeature): number {
  return filledTranslations(line).length
}

export function hasBlankLine(lines: PricingFeature[]): boolean {
  return lines.some(line => line.text.trim() === '')
}

export function sameLines(a: PricingFeature[] | undefined, b: PricingFeature[] | undefined): boolean {
  if (!a || !b) return a === b
  return (
    a.length === b.length &&
    a.every(
      (line, index) =>
        line.text === b[index].text &&
        line.included === b[index].included &&
        JSON.stringify(filledTranslations(line)) === JSON.stringify(filledTranslations(b[index]))
    )
  )
}

interface LinesEditorProps {
  /** Unique per editor, used for element ids. */
  idPrefix: string
  title: string
  description?: string
  lines: PricingFeature[]
  /** Tier blocks show a tick or a cross per line; package cards only show text. */
  showIncluded: boolean
  changed: boolean
  disabled: boolean
  /** Built-in website translations by locale, shown as placeholders so admins see what is used when a field is empty. */
  defaults: Partial<Record<TranslationLocale, Messages>>
  onChange: (lines: PricingFeature[]) => void
}

export default function LinesEditor({
  idPrefix,
  title,
  description,
  lines,
  showIncluded,
  changed,
  disabled,
  defaults,
  onChange
}: Readonly<LinesEditorProps>) {
  const update = (index: number, patch: Partial<PricingFeature>) =>
    onChange(lines.map((line, i) => (i === index ? { ...line, ...patch } : line)))
  const move = (index: number, offset: -1 | 1) => {
    const target = index + offset
    if (target < 0 || target >= lines.length) return
    const next = [...lines]
    ;[next[index], next[target]] = [next[target], next[index]]
    onChange(next)
  }
  const button =
    'inline-flex size-11 shrink-0 items-center justify-center rounded-lg border border-gray-300 bg-white text-gray-700 outline-none hover:bg-gray-100 focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-40'

  return (
    <details className="group rounded-lg border border-gray-200 bg-white">
      <summary className="flex min-h-12 cursor-pointer flex-wrap items-center justify-between gap-2 px-4 py-2 select-none">
        <span>
          <span className="font-semibold text-gray-900">{title}</span>
          <span className="ml-2 text-xs text-gray-500">{lines.length} dòng</span>
        </span>
        {changed ? <span className="rounded bg-amber-50 px-2 py-1 text-xs text-amber-800">Chưa xuất bản</span> : null}
      </summary>
      <div className="space-y-3 border-t border-gray-100 p-4">
        {description ? <p className="text-xs text-gray-500">{description}</p> : null}
        {lines.length === 0 ? <p className="text-sm text-gray-500">Chưa có dòng nào.</p> : null}
        <ul className="space-y-2">
          {lines.map((line, index) => {
            const blank = line.text.trim() === ''
            const inputId = `${idPrefix}-${index}`
            return (
              <li key={inputId} className="flex flex-wrap items-start gap-2">
                {showIncluded ? (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={line.included}
                    aria-label={`Dòng ${index + 1}: ${line.included ? 'có (dấu tick)' : 'không (dấu X)'}`}
                    title={
                      line.included
                        ? 'Có — hiện dấu tick. Bấm để đổi thành không.'
                        : 'Không — hiện dấu X. Bấm để đổi thành có.'
                    }
                    disabled={disabled}
                    onClick={() => update(index, { included: !line.included })}
                    className={`${button} ${line.included ? 'text-emerald-700' : 'text-red-600'}`}
                  >
                    {line.included ? <Check size={18} aria-hidden="true" /> : <X size={18} aria-hidden="true" />}
                  </button>
                ) : null}
                <div className="min-w-[12rem] flex-1">
                  <input
                    id={inputId}
                    aria-label={`${title} · dòng ${index + 1}`}
                    aria-invalid={blank}
                    aria-describedby={blank ? `${inputId}-error` : undefined}
                    maxLength={MAX_CONTENT_LINE_LENGTH}
                    autoComplete="off"
                    disabled={disabled}
                    value={line.text}
                    onChange={event => update(index, { text: event.target.value })}
                    className={`min-h-11 w-full rounded-lg border bg-white px-3 outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60 ${blank ? 'border-red-500' : 'border-gray-300'}`}
                  />
                  {blank ? (
                    <p id={`${inputId}-error`} className="mt-1 text-xs text-red-600">
                      Không để trống dòng. Hãy nhập nội dung hoặc xóa dòng này.
                    </p>
                  ) : null}
                  <details className="mt-1">
                    <summary className="min-h-8 cursor-pointer py-1 text-xs text-blue-700 select-none">
                      Bản dịch
                      {translatedCount(line) > 0
                        ? ` (${translatedCount(line)}/${translationLocales.length} ngôn ngữ)`
                        : ''}
                    </summary>
                    <div className="mt-1 space-y-2 rounded-lg bg-gray-50 p-3">
                      {translationLocales.map(locale => {
                        const fallback = defaults[locale]?.[line.text.trim()]
                        return (
                          <div key={locale}>
                            <label htmlFor={`${inputId}-${locale}`} className="mb-1 block text-xs text-gray-600">
                              {localeDetails[locale].name}
                            </label>
                            <input
                              id={`${inputId}-${locale}`}
                              maxLength={MAX_CONTENT_LINE_LENGTH}
                              autoComplete="off"
                              disabled={disabled}
                              value={line.translations?.[locale] ?? ''}
                              placeholder={
                                fallback ? `Đang dùng bản dịch có sẵn: ${fallback}` : 'Để trống: hiện tiếng Việt'
                              }
                              onChange={event =>
                                update(index, { translations: { ...line.translations, [locale]: event.target.value } })
                              }
                              className="min-h-11 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                            />
                          </div>
                        )
                      })}
                      <p className="text-xs text-gray-500">
                        Ô để trống sẽ dùng bản dịch có sẵn của website, nếu không có thì hiện tiếng Việt.
                      </p>
                    </div>
                  </details>
                </div>
                <button
                  type="button"
                  aria-label={`Đưa dòng ${index + 1} lên`}
                  disabled={disabled || index === 0}
                  onClick={() => move(index, -1)}
                  className={button}
                >
                  <ArrowUp size={16} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label={`Đưa dòng ${index + 1} xuống`}
                  disabled={disabled || index === lines.length - 1}
                  onClick={() => move(index, 1)}
                  className={button}
                >
                  <ArrowDown size={16} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label={`Xóa dòng ${index + 1}`}
                  disabled={disabled}
                  onClick={() => onChange(lines.filter((_, i) => i !== index))}
                  className={`${button} text-red-600`}
                >
                  <Trash2 size={16} aria-hidden="true" />
                </button>
              </li>
            )
          })}
        </ul>
        <button
          type="button"
          disabled={disabled || lines.length >= MAX_CONTENT_LINES}
          onClick={() => onChange([...lines, { text: '', included: true }])}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 text-sm font-medium outline-none hover:bg-gray-50 focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-40"
        >
          <Plus size={16} aria-hidden="true" /> Thêm dòng
        </button>
        {lines.length >= MAX_CONTENT_LINES ? (
          <p className="text-xs text-gray-500">Tối đa {MAX_CONTENT_LINES} dòng.</p>
        ) : null}
      </div>
    </details>
  )
}
