'use client'

import { useEffect, useState } from 'react'
import { ExternalLink, Eye, EyeOff, Loader2, Save, Upload } from 'lucide-react'
import { toast } from 'sonner'
import type {
  AdminPricing,
  PricingCategoryId,
  PricingContent,
  PricingFeature,
  PricingPrices,
  TranslationLocale
} from '@ndt/types'
import { loadPricingMessages } from '@/lib/i18n/catalog'
import { translationLocales } from '@/lib/i18n/locale'
import type { Messages } from '@/lib/i18n/messages'
import { getAdminPricing, publishPricing, savePricingDraft } from '@/lib/api/pricing'
import { formatPriceInput, formatPriceVnd, packagePriceFields, parsePriceInput, pricingCategories } from '@/lib/pricing'
import { useAbortableEffect } from '../hooks/useAbortableEffect'
import { getAdminErrorMessage } from '../error-message'
import LinesEditor, { hasBlankLine, sameLines } from './LinesEditor'

function priceInputs(prices: PricingPrices): Record<string, string> {
  return Object.fromEntries(Object.entries(prices).map(([id, value]) => [id, formatPriceInput(value)]))
}

export default function PricingPage() {
  const [categoryId, setCategoryId] = useState<PricingCategoryId>('ca-nhan')
  const [configuration, setConfiguration] = useState<AdminPricing | null>(null)
  const [inputs, setInputs] = useState<Record<string, string>>({})
  const [hiddenPackageIds, setHiddenPackageIds] = useState<string[]>([])
  const [content, setContent] = useState<PricingContent>({ packages: {}, tiers: {} })
  const [defaults, setDefaults] = useState<Partial<Record<TranslationLocale, Messages>>>({})
  const [loading, setLoading] = useState(true)
  const [pending, setPending] = useState<'draft' | 'publish' | null>(null)
  const [loadError, setLoadError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [conflict, setConflict] = useState(false)
  const [retry, setRetry] = useState(0)
  const category = pricingCategories.find(item => item.id === categoryId)!
  const priceFields = category.packages.flatMap(packagePriceFields)

  // Built-in translations are only placeholders, so a failed load just leaves them out.
  useEffect(() => {
    let active = true
    void Promise.all(translationLocales.map(async locale => [locale, await loadPricingMessages(locale)] as const))
      .then(entries => {
        if (active) setDefaults(Object.fromEntries(entries))
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [])

  useAbortableEffect(
    signal => {
      setLoading(true)
      setLoadError('')
      setSaveError('')
      setConflict(false)
      setConfiguration(null)
      getAdminPricing(categoryId, signal)
        .then(data => {
          if (signal.aborted) return
          setConfiguration(data)
          setInputs(priceInputs(data.draft))
          setHiddenPackageIds(data.draftHiddenPackageIds ?? [])
          setContent(data.draftContent)
        })
        .catch(cause => {
          if (!signal.aborted) setLoadError(getAdminErrorMessage(cause, 'Không thể tải bảng giá. Hãy thử lại.'))
        })
        .finally(() => {
          if (!signal.aborted) setLoading(false)
        })
    },
    [categoryId, retry]
  )

  const invalid = priceFields.filter(item => parsePriceInput(inputs[item.id] ?? '') === null)
  const tiers = category.tiers ?? []
  const cardPackages = category.packages.filter(item => item.features !== undefined)
  const packageContentChanged = (id: string, against: PricingContent) =>
    !sameLines(content.packages[id], against.packages[id])
  const tierContentChanged = (id: string, against: PricingContent) => !sameLines(content.tiers[id], against.tiers[id])
  const unsaved = configuration
    ? category.packages.filter(
        item =>
          packagePriceFields(item).some(
            field => parsePriceInput(inputs[field.id] ?? '') !== configuration.draft[field.id]
          ) ||
          hiddenPackageIds.includes(item.id) !== (configuration.draftHiddenPackageIds ?? []).includes(item.id) ||
          packageContentChanged(item.id, configuration.draftContent)
      )
    : []
  const unsavedTiers = configuration
    ? tiers.filter(tier => tierContentChanged(tier.id, configuration.draftContent))
    : []
  const unpublished = configuration
    ? category.packages.filter(
        item =>
          packagePriceFields(item).some(
            field => parsePriceInput(inputs[field.id] ?? '') !== configuration.published[field.id]
          ) ||
          hiddenPackageIds.includes(item.id) !== (configuration.publishedHiddenPackageIds ?? []).includes(item.id) ||
          packageContentChanged(item.id, configuration.publishedContent)
      )
    : []
  const unpublishedTiers = configuration
    ? tiers.filter(tier => tierContentChanged(tier.id, configuration.publishedContent))
    : []
  const unsavedCount = unsaved.length + unsavedTiers.length
  const unpublishedCount = unpublished.length + unpublishedTiers.length
  const dirty = unsavedCount > 0
  const blankContent =
    cardPackages.some(item => hasBlankLine(content.packages[item.id] ?? [])) ||
    tiers.some(tier => hasBlankLine(content.tiers[tier.id] ?? []))
  const busy = pending !== null

  useEffect(() => {
    if (!dirty) return
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    const navigate = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest('a') : null
      if (
        !link ||
        link.target === '_blank' ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        !link.href ||
        link.href === window.location.href
      )
        return
      if (!window.confirm('Có thay đổi chưa lưu. Bạn muốn rời trang và bỏ các thay đổi này?')) {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    window.addEventListener('beforeunload', beforeUnload)
    document.addEventListener('click', navigate, true)
    return () => {
      window.removeEventListener('beforeunload', beforeUnload)
      document.removeEventListener('click', navigate, true)
    }
  }, [dirty])

  function selectCategory(id: PricingCategoryId) {
    if (busy || id === categoryId) return
    if (dirty && !window.confirm('Có thay đổi chưa lưu. Bạn muốn đổi nhóm và bỏ các thay đổi này?')) return
    setConfiguration(null)
    setLoading(true)
    setCategoryId(id)
  }

  async function save(action: 'draft' | 'publish') {
    if (
      !configuration ||
      busy ||
      invalid.length ||
      blankContent ||
      conflict ||
      (action === 'draft' ? !dirty : !unpublishedCount)
    )
      return
    setPending(action)
    setSaveError('')
    const prices = Object.fromEntries(priceFields.map(item => [item.id, parsePriceInput(inputs[item.id])!]))
    try {
      const input = { revision: configuration.revision, prices, hiddenPackageIds, content }
      const result = await (action === 'draft'
        ? savePricingDraft(categoryId, input)
        : publishPricing(categoryId, input))
      setConfiguration(result)
      setInputs(priceInputs(result.draft))
      setHiddenPackageIds(result.draftHiddenPackageIds ?? [])
      setContent(result.draftContent)
      toast.success(
        action === 'draft'
          ? 'Đã lưu nháp. Bảng giá trên website chưa thay đổi.'
          : 'Đã xuất bản bảng giá, nội dung và trạng thái bán. Website sẽ cập nhật khi tải lại trang.'
      )
    } catch (cause) {
      setSaveError(getAdminErrorMessage(cause, 'Không thể lưu bảng giá. Các thay đổi vẫn được giữ để thử lại.'))
      if (cause && typeof cause === 'object' && 'status' in cause && cause.status === 409) setConflict(true)
    } finally {
      setPending(null)
    }
  }

  return (
    <div className="space-y-6 text-gray-900 [color-scheme:light]">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold">Quản lý bảng giá</h1>
          <p className="mt-2 text-sm text-gray-600">
            Chỉnh giá, nội dung các dòng, ngừng bán hoặc mở bán lại từng gói. Xuất bản để cập nhật lên website.
          </p>
        </div>
        <a
          href={`/bang-gia/${categoryId}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-gray-300 bg-white px-4 text-sm font-medium hover:bg-gray-50"
        >
          <ExternalLink size={16} aria-hidden="true" /> Xem bảng giá
        </a>
      </header>

      <nav aria-label="Nhóm bảng giá" className="flex gap-1 overflow-x-auto border-b border-gray-200">
        {pricingCategories.map(item => (
          <button
            key={item.id}
            type="button"
            disabled={busy}
            aria-current={item.id === categoryId ? 'page' : undefined}
            onClick={() => selectCategory(item.id)}
            className={`min-h-12 shrink-0 border-b-2 px-4 text-sm font-medium disabled:opacity-50 ${item.id === categoryId ? 'border-blue-600 text-blue-600' : 'border-transparent text-gray-600 hover:text-gray-900'}`}
          >
            {item.label}
          </button>
        ))}
      </nav>

      {loading ? (
        <p role="status" className="flex items-center gap-2 py-12 text-gray-500">
          <Loader2 size={18} className="animate-spin" aria-hidden="true" /> Đang tải bảng giá…
        </p>
      ) : null}
      {!loading && loadError ? (
        <div className="rounded-xl border border-red-200 bg-white p-6">
          <p role="alert" className="text-red-700">
            {loadError}
          </p>
          <button
            type="button"
            onClick={() => setRetry(value => value + 1)}
            className="mt-3 min-h-11 rounded-lg border border-gray-300 px-4 text-sm"
          >
            Thử lại
          </button>
        </div>
      ) : null}

      {!loading && configuration ? (
        <>
          <section className="min-w-0 overflow-hidden rounded-xl border border-gray-200 bg-white">
            <div className="flex items-center justify-between gap-3 border-b border-gray-200 p-5">
              <h2 className="font-semibold">Các gói dịch vụ · {category.label}</h2>
              <span className="rounded-md border border-gray-200 px-2 py-1 text-xs text-gray-600">VNĐ</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-left text-sm">
                <thead className="bg-gray-50 text-xs text-gray-500">
                  <tr>
                    <th scope="col" className="px-5 py-3">
                      Gói dịch vụ
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Giá trên website
                    </th>
                    <th scope="col" className="px-5 py-3">
                      Giá chỉnh sửa (VNĐ)
                    </th>
                    <th scope="col" className="px-5 py-3">
                      Trạng thái bán
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {category.packages.map(item => {
                    const fields = packagePriceFields(item)
                    const hidden = hiddenPackageIds.includes(item.id)
                    const publishedHidden = (configuration.publishedHiddenPackageIds ?? []).includes(item.id)
                    const changed =
                      fields.some(
                        field => parsePriceInput(inputs[field.id] ?? '') !== configuration.published[field.id]
                      ) || hidden !== publishedHidden
                    return (
                      <tr key={item.id} className={hidden ? 'bg-gray-50/70' : undefined}>
                        <th scope="row" className="px-5 py-4 font-normal">
                          <span className="font-semibold text-gray-900">{item.name}</span>
                          <p className="mt-1 text-xs text-gray-500">
                            {item.tier} · /{item.unit}
                          </p>
                          {changed ? (
                            <span className="mt-2 inline-block rounded bg-amber-50 px-2 py-1 text-xs text-amber-800">
                              Chưa xuất bản
                            </span>
                          ) : null}
                        </th>
                        <td className="px-4 py-4 whitespace-nowrap text-gray-600 tabular-nums">
                          {publishedHidden ? (
                            <span className="inline-flex items-center gap-1.5 text-gray-500">
                              <EyeOff size={14} aria-hidden="true" /> Đã ẩn
                            </span>
                          ) : (
                            <div className="space-y-3">
                              {fields.map(field => (
                                <div key={field.id}>
                                  {fields.length > 1 ? (
                                    <p className="mb-1 text-xs text-gray-500">{field.label}</p>
                                  ) : null}
                                  {formatPriceVnd(configuration.published[field.id])}
                                </div>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="px-5 py-4">
                          <div className="space-y-3">
                            {fields.map(field => {
                              const value = parsePriceInput(inputs[field.id] ?? '')
                              const hasError = value === null
                              return (
                                <div key={field.id}>
                                  {fields.length > 1 ? (
                                    <label htmlFor={`price-${field.id}`} className="mb-1 block text-xs text-gray-500">
                                      {field.label}
                                    </label>
                                  ) : null}
                                  <input
                                    id={`price-${field.id}`}
                                    aria-label={`Giá ${item.name}${field.id !== item.id ? ` · ${field.label}` : ''}`}
                                    aria-invalid={hasError}
                                    aria-describedby={hasError ? `error-${field.id}` : undefined}
                                    inputMode="numeric"
                                    autoComplete="off"
                                    maxLength={15}
                                    disabled={busy}
                                    value={inputs[field.id] ?? ''}
                                    onChange={event =>
                                      setInputs(previous => ({ ...previous, [field.id]: event.target.value }))
                                    }
                                    onBlur={() => {
                                      if (value !== null)
                                        setInputs(previous => ({ ...previous, [field.id]: formatPriceInput(value) }))
                                    }}
                                    className={`min-h-11 w-40 rounded-lg border bg-white px-3 tabular-nums outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60 ${hasError ? 'border-red-500' : 'border-gray-300'}`}
                                  />
                                  {hasError ? (
                                    <p id={`error-${field.id}`} className="mt-1 max-w-44 text-xs text-red-600">
                                      Nhập từ 1 đến 999.999.999 đồng, không có số lẻ.
                                    </p>
                                  ) : null}
                                </div>
                              )
                            })}
                          </div>
                        </td>
                        <td className="px-5 py-4">
                          <p className={`mb-2 text-xs font-medium ${hidden ? 'text-gray-500' : 'text-emerald-700'}`}>
                            {hidden ? 'Ngừng bán' : 'Đang bán'}
                          </p>
                          <button
                            type="button"
                            aria-label={`${hidden ? 'Mở bán lại' : 'Ngừng bán'} ${item.name}`}
                            disabled={busy}
                            onClick={() =>
                              setHiddenPackageIds(previous =>
                                previous.includes(item.id)
                                  ? previous.filter(id => id !== item.id)
                                  : [...previous, item.id]
                              )
                            }
                            className={`inline-flex min-h-11 items-center gap-2 rounded-lg border px-3 text-sm font-medium whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50 ${hidden ? 'border-blue-200 bg-white text-blue-700 hover:bg-blue-50' : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-100'}`}
                          >
                            {hidden ? <Eye size={16} aria-hidden="true" /> : <EyeOff size={16} aria-hidden="true" />}
                            {hidden ? 'Mở bán lại' : 'Ngừng bán'}
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <p className="border-t border-gray-100 p-5 text-xs leading-5 text-gray-500">
              Nhập số tiền đầy đủ bằng VNĐ. Giá theo người giữ nguyên đơn vị /người. Các dịch vụ kèm thêm và điều khoản
              giữ nội dung hiện tại. Gói ngừng bán sẽ được ẩn sau khi xuất bản; giá được giữ để mở bán lại.
            </p>
          </section>

          {tiers.length > 0 ? (
            <section className="space-y-3 rounded-xl border border-gray-200 bg-white p-5">
              <div>
                <h2 className="font-semibold">Khung giới thiệu nhóm gói · {category.label}</h2>
                <p className="mt-1 text-xs leading-5 text-gray-500">
                  Các dòng trong khung xám lớn phía trên các gói. Bấm nút tròn đầu dòng để đổi giữa dấu tick (có) và dấu
                  X (không có).
                </p>
              </div>
              {tiers.map(tier => (
                <LinesEditor
                  key={tier.id}
                  idPrefix={`tier-${tier.id}`}
                  title={`Nhóm ${tier.label}`}
                  lines={content.tiers[tier.id] ?? []}
                  showIncluded
                  changed={tierContentChanged(tier.id, configuration.publishedContent)}
                  disabled={busy}
                  defaults={defaults}
                  onChange={(lines: PricingFeature[]) =>
                    setContent(previous => ({ ...previous, tiers: { ...previous.tiers, [tier.id]: lines } }))
                  }
                />
              ))}
            </section>
          ) : null}

          {cardPackages.length > 0 ? (
            <section className="space-y-3 rounded-xl border border-gray-200 bg-white p-5">
              <div>
                <h2 className="font-semibold">Nội dung từng gói · {category.label}</h2>
                <p className="mt-1 text-xs leading-5 text-gray-500">
                  Các dòng hiển thị trong thẻ của từng gói. Thêm, xóa hoặc sắp xếp lại; tối đa 20 dòng, mỗi dòng không
                  quá 200 ký tự.
                </p>
              </div>
              {cardPackages.map(item => (
                <LinesEditor
                  key={item.id}
                  idPrefix={`package-${item.id}`}
                  title={item.name}
                  lines={content.packages[item.id] ?? []}
                  showIncluded={false}
                  changed={packageContentChanged(item.id, configuration.publishedContent)}
                  disabled={busy}
                  defaults={defaults}
                  onChange={(lines: PricingFeature[]) =>
                    setContent(previous => ({ ...previous, packages: { ...previous.packages, [item.id]: lines } }))
                  }
                />
              ))}
            </section>
          ) : null}

          {saveError ? (
            <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
              <p role="alert">{saveError}</p>
              {conflict ? (
                <button
                  type="button"
                  onClick={() => {
                    if (!dirty || window.confirm('Tải lại sẽ bỏ các thay đổi chưa lưu. Bạn muốn tiếp tục?'))
                      setRetry(value => value + 1)
                  }}
                  className="mt-2 min-h-11 rounded-lg border border-red-300 bg-white px-4 font-medium"
                >
                  Tải lại bảng giá
                </button>
              ) : null}
            </div>
          ) : null}

          <footer className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
            <div aria-live="polite" className="text-sm">
              <p className={dirty ? 'text-amber-700' : 'text-gray-600'}>
                {dirty ? `${unsavedCount} mục có thay đổi chưa lưu.` : 'Đã lưu các thay đổi.'}
              </p>
              <p className="mt-1 text-xs text-gray-500">
                {unpublishedCount
                  ? `${unpublishedCount} mục có giá, nội dung hoặc trạng thái bán khác website trong nhóm ${category.label}.`
                  : 'Giá, nội dung và trạng thái bán đang trùng với website.'}
              </p>
              {blankContent ? (
                <p role="alert" className="mt-1 text-xs text-red-600">
                  Có dòng nội dung đang để trống. Hãy nhập nội dung hoặc xóa dòng đó trước khi lưu.
                </p>
              ) : null}
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={!dirty || busy}
                onClick={() => {
                  setInputs(priceInputs(configuration.draft))
                  setHiddenPackageIds(configuration.draftHiddenPackageIds ?? [])
                  setContent(configuration.draftContent)
                  if (!conflict) setSaveError('')
                }}
                className="min-h-11 rounded-lg border border-gray-300 px-4 text-sm font-medium text-gray-600 hover:bg-gray-50 disabled:opacity-40"
              >
                Hủy thay đổi
              </button>
              <button
                type="button"
                disabled={!dirty || busy || !!invalid.length || blankContent || conflict}
                onClick={() => void save('draft')}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-gray-300 px-4 text-sm font-medium hover:bg-gray-50 disabled:opacity-40"
              >
                {pending === 'draft' ? (
                  <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                ) : (
                  <Save size={16} aria-hidden="true" />
                )}
                {pending === 'draft' ? 'Đang lưu…' : 'Lưu nháp'}
              </button>
              <button
                type="button"
                disabled={!unpublishedCount || busy || !!invalid.length || blankContent || conflict}
                onClick={() => void save('publish')}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-40"
              >
                {pending === 'publish' ? (
                  <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                ) : (
                  <Upload size={16} aria-hidden="true" />
                )}
                {pending === 'publish' ? 'Đang xuất bản…' : 'Xuất bản giá'}
              </button>
            </div>
          </footer>
        </>
      ) : null}
    </div>
  )
}
