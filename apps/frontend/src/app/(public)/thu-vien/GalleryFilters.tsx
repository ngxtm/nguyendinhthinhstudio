'use client'

import { useEffect, useOptimistic, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Search, X } from 'lucide-react'
import type { GalleryFilterOptions } from '@/lib/api/albums'
import {
  galleryFiltersHref,
  hasGalleryFilters,
  MAX_FILTER_TAGS,
  MAX_SEARCH_LENGTH,
  normalizeSearch,
  type GalleryFilters as Filters
} from '@/lib/gallery-filters'
import { useLocalization } from '@/lib/i18n/client'

const NO_FILTERS: Filters = { category: '', tags: [], search: '' }
const FIELD =
  'h-11 w-full rounded-lg border border-neutral-300 bg-white text-base text-neutral-900 focus:border-neutral-900 focus:ring-1 focus:ring-neutral-900 focus:outline-none dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100 dark:focus:border-neutral-100 dark:focus:ring-neutral-100'

export default function GalleryFilters({ filters, options }: { filters: Filters; options: GalleryFilterOptions }) {
  const { t } = useLocalization()
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  // Shows a choice at once, and lets a quick second choice build on the first.
  const [chosen, setChosen] = useOptimistic(filters)
  const [text, setText] = useState(filters.search)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  // Follow the address when it changes without typing, such as the Back button.
  useEffect(() => {
    if (isPending || timer.current) return
    setText(current => (normalizeSearch(current) === filters.search ? current : filters.search))
  }, [filters.search, isPending])

  useEffect(() => () => clearTimeout(timer.current), [])

  function apply(change: Partial<Filters>, search = text) {
    clearTimeout(timer.current)
    timer.current = undefined
    const next = { ...chosen, search: normalizeSearch(search), ...change }
    const href = galleryFiltersHref(next)
    if (href === galleryFiltersHref(chosen)) return
    // One Back press should leave a search, not undo it letter by letter. While a
    // choice is still loading, the address is the older one, so never replace that.
    const typing = !isPending && !Object.keys(change).length && filters.search && next.search
    startTransition(() => {
      setChosen(next)
      router[typing ? 'replace' : 'push'](href, { scroll: false })
    })
  }

  function type(value: string) {
    setText(value)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => applyLatest.current(value), 300)
  }

  // The timer must see choices made after the last keystroke.
  const applyLatest = useRef((_search: string) => {})
  useEffect(() => {
    applyLatest.current = search => apply({}, search)
  })

  function clear() {
    setText('')
    apply(NO_FILTERS, '')
  }

  function toggle(slug: string) {
    const tags = chosen.tags.includes(slug) ? chosen.tags.filter(tag => tag !== slug) : [...chosen.tags, slug].sort()
    apply({ tags })
  }

  return (
    <section aria-label={t('Lọc bộ ảnh')} className="mb-8 space-y-4">
      <form
        role="search"
        className="mx-auto grid max-w-3xl gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,16rem)]"
        onSubmit={event => {
          event.preventDefault()
          apply({})
        }}
      >
        <div className="relative">
          <Search
            aria-hidden
            size={18}
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-neutral-500"
          />
          <input
            type="search"
            aria-label={t('Tìm bộ ảnh')}
            placeholder={t('Tìm theo tên hoặc phong cách')}
            value={text}
            maxLength={MAX_SEARCH_LENGTH}
            onChange={event => type(event.target.value)}
            className={`${FIELD} pr-3 pl-10`}
          />
        </div>
        <select
          aria-label={t('Danh mục')}
          value={chosen.category}
          onChange={event => apply({ category: event.target.value })}
          className={`${FIELD} px-3`}
        >
          <option value="">{t('Tất cả danh mục')}</option>
          {options.categories.map(({ slug, name, count }) => (
            <option key={slug} value={slug} disabled={count === 0 && slug !== chosen.category}>
              {name} ({count})
            </option>
          ))}
        </select>
      </form>

      <div
        role="group"
        aria-label={t('Thẻ')}
        className="-mx-4 flex gap-2 overflow-x-auto px-4 py-1 sm:mx-0 sm:flex-wrap sm:justify-center sm:overflow-visible sm:px-0"
      >
        {options.tags.map(({ slug, name, count }) => {
          const selected = chosen.tags.includes(slug)
          return (
            <button
              key={slug}
              type="button"
              aria-pressed={selected}
              // A chosen tag can always be removed, even when nothing matches.
              disabled={!selected && (count === 0 || chosen.tags.length >= MAX_FILTER_TAGS)}
              onClick={() => toggle(slug)}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-4 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900 disabled:cursor-not-allowed disabled:opacity-40 dark:focus-visible:outline-white ${
                selected
                  ? 'border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-neutral-900'
                  : 'border-neutral-300 text-neutral-700 enabled:hover:border-neutral-900 dark:border-neutral-700 dark:text-neutral-200 dark:enabled:hover:border-neutral-300'
              }`}
            >
              {name}
              {selected ? (
                <X aria-hidden size={14} />
              ) : (
                <span className="text-xs tabular-nums opacity-70">{count}</span>
              )}
            </button>
          )
        })}
      </div>

      <div className="flex min-h-11 flex-wrap items-center justify-center gap-x-4 text-sm">
        <p role="status" className="font-medium text-neutral-900 dark:text-neutral-100">
          {isPending ? t('Đang lọc…') : t('{count} bộ ảnh', { count: options.total })}
        </p>
        {hasGalleryFilters(chosen) || text ? (
          <button
            type="button"
            onClick={clear}
            className="px-2 py-2 font-medium text-neutral-600 underline underline-offset-4 hover:text-neutral-900 dark:text-neutral-300 dark:hover:text-neutral-100"
          >
            {t('Xóa bộ lọc')}
          </button>
        ) : null}
      </div>
    </section>
  )
}
