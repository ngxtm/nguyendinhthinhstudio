/**
 * Edit Album Page
 * Form để chỉnh sửa album
 */

'use client'

import { useState, useEffect } from 'react'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { ArrowLeft, RefreshCw, Sparkles, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import {
  getAlbum,
  getAdminAlbumById,
  updateAlbum,
  deleteAlbum,
  getTags,
  getCategories,
  ApiError,
  type UpdateAlbumDto,
  type Tag,
  type Album,
  normalizeAlbumTags,
  type Category as ApiCategory
} from '@/lib/api'
import { suggestMissingLabels, type MissingLabels, type SuggestedLabel } from '@/lib/api/album-suggestions'
import CategoryCombobox from '../../../components/CategoryCombobox'
import ConfirmDialog from '../../../components/ConfirmDialog'
import ContentTranslationButton from '../../../components/ContentTranslationDialog'
import { getAdminAlbumDetailHref, getAdminAlbumListHref, parseAdminAlbumListContext } from '../../list-context'

function albumFields(albumData: Album) {
  return {
    title: albumData.title,
    slug: albumData.slug,
    description: albumData.description || '',
    shootDate: albumData.shootDate?.slice(0, 10) ?? '',
    categoryIds: (albumData.categories || []).filter(cat => cat.source === 'manual').map(cat => cat.id),
    tagSlugs: normalizeAlbumTags(albumData.tags).map(tag => tag.slug),
    status: albumData.status,
    isFeatured: albumData.isFeatured,
    metaTitle: albumData.metaTitle || '',
    metaDescription: albumData.metaDescription || ''
  }
}

type AlbumForm = ReturnType<typeof albumFields>

function albumChanges(album: Album, form: AlbumForm): Partial<AlbumForm> {
  const initial = albumFields(album)
  const changed = Object.entries(form).filter(([key, value]) => {
    const original = initial[key as keyof AlbumForm]
    if (Array.isArray(value) && Array.isArray(original)) {
      return value.length !== original.length || value.some(item => !original.includes(item))
    }
    return value !== original
  })
  return Object.fromEntries(changed)
}

function albumPatch(album: Album, form: AlbumForm): UpdateAlbumDto {
  const patch: UpdateAlbumDto = albumChanges(album, form)
  // Keep empty strings in the form during a conflict. Only the API uses null to clear.
  for (const field of ['description', 'shootDate', 'metaTitle', 'metaDescription'] as const) {
    if (patch[field]?.trim() === '') patch[field] = null
  }
  if (patch.tagSlugs || patch.categoryIds) patch.classificationVersion = album.classificationVersion
  return patch
}

function suggestionError(error: unknown) {
  const details = (error instanceof ApiError ? error.data : undefined) as
    | { code?: string; primary?: string; backup?: string }
    | undefined
  if (details?.code === 'album_ai_disabled') return 'Gợi ý bằng AI đang tắt.'
  if (details?.code === 'album_ai_busy') return 'AI đang bận. Hãy thử lại sau ít phút.'
  if ([details?.primary, details?.backup].includes('quota')) return 'AI đã hết hạn mức. Hãy thử lại sau hoặc tự chọn.'
  return 'AI chưa gợi ý được. Hãy thử lại sau ít phút hoặc tự chọn.'
}

export default function EditAlbumPage() {
  const params = useParams()
  const router = useRouter()
  const searchParams = useSearchParams()
  const slug = params.id as string // Using 'id' param which is actually a slug
  const listContext = parseAdminAlbumListContext(searchParams)
  const albumListHref = getAdminAlbumListHref(listContext)

  const [album, setAlbum] = useState<Album | null>(null)
  const [loading, setLoading] = useState(false)
  const [labelConflict, setLabelConflict] = useState(false)
  const [asking, setAsking] = useState(false)
  const [suggestions, setSuggestions] = useState<MissingLabels | { error: string } | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)
  const [loadingData, setLoadingData] = useState(true)
  const [tags, setTags] = useState<Tag[]>([])
  const [categories, setCategories] = useState<ComboboxCategory[]>([])
  const [selectedCategories, setSelectedCategories] = useState<ComboboxCategory[]>([])
  const [formData, setFormData] = useState<AlbumForm>({
    title: '',
    slug: '',
    description: '',
    shootDate: '',
    categoryIds: [],
    tagSlugs: [],
    status: 'draft',
    isFeatured: false,
    metaTitle: '',
    metaDescription: ''
  })

  useEffect(() => {
    if (slug) {
      loadData()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug])

  type ComboboxCategory = {
    id: string
    name: string
    slug: string
    parent?: {
      id: string
      name: string
      slug: string
    } | null
  }

  function mapCategoryToOption(category: ApiCategory): ComboboxCategory {
    return {
      id: category.id,
      name: category.name,
      slug: category.slug,
      parent: category.parent
        ? {
            id: category.parent.id,
            name: category.parent.name,
            slug: category.parent.slug
          }
        : null
    }
  }

  async function loadData() {
    try {
      setLoadingData(true)
      const [albumData, allTags, allCategories] = await Promise.all([
        getAlbum(slug, true), // Authenticated read for draft albums
        getTags(true),
        getCategories(true)
      ])

      setAlbum(albumData)
      setTags(allTags)
      const mappedCategories = allCategories.map(mapCategoryToOption)
      setCategories(mappedCategories)

      const initial = albumFields(albumData)
      setSelectedCategories(mappedCategories.filter(cat => initial.categoryIds.includes(cat.id)))
      setFormData(initial)
      setLabelConflict(false)
    } catch (error) {
      console.error('Failed to load data:', error)
      toast.error('Không thể tải bộ ảnh')
    } finally {
      setLoadingData(false)
    }
  }

  async function reloadClassification() {
    if (!album || loading) return
    setLoading(true)
    try {
      const [current, allTags, allCategories] = await Promise.all([
        getAdminAlbumById(album.id),
        getTags(true),
        getCategories(true)
      ])
      if (current.id !== album.id) throw new Error('Album changed')
      const options = allCategories.map(mapCategoryToOption)
      const latest = albumFields(current)
      const { categoryIds, tagSlugs } = latest
      setTags(allTags)
      setCategories(options)
      setSelectedCategories(options.filter(cat => categoryIds.includes(cat.id)))
      // A concurrent rename invalidates the route slug. Keep only locally edited metadata.
      setAlbum(current)
      setFormData(fields => {
        const edits = albumChanges(album, fields)
        return { ...latest, ...edits, categoryIds, tagSlugs }
      })
      setLabelConflict(false)
      toast.success('Đã tải lại thẻ và danh mục. Bạn có thể chọn lại trước khi lưu.')
    } catch {
      toast.error('Không thể tải lại thẻ và danh mục. Vui lòng thử lại.')
    } finally {
      setLoading(false)
    }
  }

  async function handleRefresh() {
    const [allTags, allCategories] = await Promise.all([getTags(true), getCategories(true)])
    setTags(allTags)
    const mappedCategories = allCategories.map(mapCategoryToOption)
    setCategories(mappedCategories)

    setSelectedCategories(prev => {
      if (prev.length === 0) return prev
      const mapped = prev
        .map(cat => mappedCategories.find(c => c.id === cat.id))
        .filter((cat): cat is ComboboxCategory => Boolean(cat))
      if (mapped.length !== prev.length) {
        setFormData(current => ({
          ...current,
          categoryIds: mapped.map(cat => cat.id)
        }))
      }
      return mapped
    })

    toast.success('Đã tải lại danh sách')
  }

  function handleCategoryChange(categories: ComboboxCategory[]) {
    setSelectedCategories(categories)
    setFormData(current => ({
      ...current,
      categoryIds: categories.map(cat => cat.id)
    }))
  }

  function generateSlug(title: string) {
    return title
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/[^a-z0-9\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
  }

  function handleTitleChange(title: string) {
    setFormData(current => ({
      ...current,
      title,
      slug: current.slug === generateSlug(current.title ?? '') || !current.slug ? generateSlug(title) : current.slug
    }))
  }

  function toggleTag(tagSlug: string) {
    const currentTags = formData.tagSlugs || []
    if (currentTags.includes(tagSlug)) {
      setFormData(current => ({
        ...current,
        tagSlugs: currentTags.filter(s => s !== tagSlug)
      }))
    } else {
      setFormData(current => ({
        ...current,
        tagSlugs: [...currentTags, tagSlug]
      }))
    }
  }

  function toggleSuggestedCategory(label: SuggestedLabel) {
    handleCategoryChange(
      formData.categoryIds.includes(label.id)
        ? selectedCategories.filter(cat => cat.id !== label.id)
        : [...selectedCategories, categories.find(cat => cat.id === label.id) ?? label]
    )
  }

  async function askForSuggestions() {
    if (!album) return
    setAsking(true)
    setSuggestions(null)
    try {
      setSuggestions(await suggestMissingLabels(album.id))
    } catch (error) {
      setSuggestions({ error: suggestionError(error) })
    } finally {
      setAsking(false)
    }
  }

  function renderSuggestions(
    title: string,
    labels: SuggestedLabel[],
    isSelected: (label: SuggestedLabel) => boolean,
    toggle: (label: SuggestedLabel) => void
  ) {
    if (labels.length === 0) return null
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-gray-600">{title}:</span>
        {labels.map(label => (
          <button
            key={label.id}
            type="button"
            aria-pressed={isSelected(label)}
            onClick={() => toggle(label)}
            className={`rounded-full border px-3 py-1.5 font-medium transition-colors ${
              isSelected(label)
                ? 'border-blue-600 bg-blue-600 text-white'
                : 'border-blue-300 bg-white text-blue-800 hover:bg-blue-100'
            }`}
          >
            {label.name} <span className="font-normal opacity-75">{Math.round(label.score * 100)}%</span>
          </button>
        ))}
      </div>
    )
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()

    if (!formData.title?.trim()) {
      toast.error('Vui lòng nhập tên bộ ảnh')
      return
    }

    if (!formData.categoryIds || formData.categoryIds.length === 0) {
      toast.error('Vui lòng chọn ít nhất một danh mục')
      return
    }

    if (!album) return

    try {
      setLoading(true)
      const changes = albumPatch(album, formData)
      const updated = Object.keys(changes).length ? await updateAlbum(album.id, changes) : album
      toast.success('Đã cập nhật bộ ảnh!')

      router.push(getAdminAlbumDetailHref(updated.slug, listContext))
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.status === 409 &&
        (error.data as { code?: string } | undefined)?.code === 'album_classification_changed'
      ) {
        setLabelConflict(true)
        return
      }
      console.error('Failed to update album:', error)
      toast.error('Không thể cập nhật bộ ảnh. Vui lòng thử lại.')
    } finally {
      setLoading(false)
    }
  }

  function requestDeleteAlbum(): void {
    if (!deleting) setDeleteConfirmOpen(true)
  }

  async function handleConfirmDeleteAlbum(): Promise<void> {
    if (!album || deleting || !deleteConfirmOpen) return

    try {
      setDeleting(true)
      await deleteAlbum(album.id)
      toast.success('Đã xóa bộ ảnh!')
      router.replace(albumListHref)
    } catch (error) {
      console.error('Failed to delete album:', error)
      toast.error('Không thể xóa bộ ảnh')
      setDeleting(false)
    }
  }

  if (loadingData) {
    return (
      <div className="flex h-64 items-center justify-center">
        <p className="text-gray-500">Đang tải...</p>
      </div>
    )
  }

  if (!album) {
    return (
      <div className="py-12 text-center">
        <p className="mb-4 text-gray-500">Không tìm thấy bộ ảnh</p>
        <Link href={albumListHref} className="text-blue-600 hover:underline">
          Quay lại danh sách bộ ảnh
        </Link>
      </div>
    )
  }

  return (
    <div>
      {/* Header */}
      <div className="mb-8">
        <Link
          href={getAdminAlbumDetailHref(album.slug, listContext)}
          className="mb-4 inline-flex items-center gap-2 text-gray-600 hover:text-gray-900"
        >
          <ArrowLeft size={20} />
          Quay lại
        </Link>
        <h1 className="text-3xl font-bold text-gray-900">Chỉnh sửa bộ ảnh</h1>
        <p className="mt-1 text-gray-500">{album.title}</p>
        <div className="mt-4">
          <ContentTranslationButton
            resource="albums"
            id={album.id}
            source={{
              title: album.title,
              description: album.description,
              metaTitle: album.metaTitle,
              metaDescription: album.metaDescription
            }}
          />
        </div>
      </div>

      {/* Form */}
      <form onSubmit={handleSubmit} className="max-w-3xl">
        <div className="space-y-6 rounded-lg bg-white p-6 shadow">
          {/* Title */}
          <div>
            <label className="mb-2 block text-sm font-medium text-gray-700">
              Tên bộ ảnh <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              value={formData.title}
              onChange={e => handleTitleChange(e.target.value)}
              className="w-full rounded-lg border border-gray-300 px-4 py-2 focus:border-transparent focus:ring-2 focus:ring-blue-500"
              placeholder="Nàng Sen - Bộ ảnh làm đẹp"
              required
            />
          </div>

          {/* Slug */}
          <div>
            <label className="mb-2 block text-sm font-medium text-gray-700">Đường dẫn (slug)</label>
            <input
              type="text"
              value={formData.slug}
              onChange={e => setFormData(current => ({ ...current, slug: e.target.value }))}
              className="w-full rounded-lg border border-gray-300 px-4 py-2 focus:border-transparent focus:ring-2 focus:ring-blue-500"
              placeholder="nang-sen-bo-anh-lam-dep"
            />
            <p className="mt-1 text-sm text-gray-500">Đường dẫn: /thu-vien/{formData.slug || 'bo-anh-slug'}</p>
            <p className="mt-1 text-sm text-amber-600">⚠️ Thay đổi đường dẫn sẽ thay đổi URL của bộ ảnh</p>
          </div>

          {/* Description */}
          <div>
            <label className="mb-2 block text-sm font-medium text-gray-700">Mô tả</label>
            <textarea
              value={formData.description}
              onChange={e => setFormData(current => ({ ...current, description: e.target.value }))}
              rows={4}
              className="w-full rounded-lg border border-gray-300 px-4 py-2 focus:border-transparent focus:ring-2 focus:ring-blue-500"
              placeholder="Bộ ảnh đẹp với chủ đề hoa sen..."
            />
          </div>

          {/* Shoot Date */}
          <div>
            <label className="mb-2 block text-sm font-medium text-gray-700">Ngày Chụp</label>
            <input
              type="date"
              value={formData.shootDate}
              onChange={e => setFormData(current => ({ ...current, shootDate: e.target.value }))}
              className="w-full rounded-lg border border-gray-300 px-4 py-2 focus:border-transparent focus:ring-2 focus:ring-blue-500"
            />
            <p className="mt-1 text-sm text-gray-500">Ngày thực hiện buổi chụp (tùy chọn)</p>
          </div>

          {/* Category */}
          <div className="flex gap-2">
            <div className="flex-1">
              <CategoryCombobox
                categories={categories}
                selected={selectedCategories}
                onChange={handleCategoryChange}
                label="Danh mục"
                required={true}
                disabled={loadingData}
              />
            </div>
            <button
              type="button"
              onClick={handleRefresh}
              disabled={loadingData}
              className="mt-8 h-[42px] rounded-lg border border-gray-300 px-3 py-2 transition-colors hover:bg-gray-50 disabled:opacity-50"
              title="Tải lại danh sách"
            >
              <RefreshCw size={20} className={loadingData ? 'animate-spin' : ''} />
            </button>
          </div>

          {/* Tags */}
          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <label className="text-sm font-medium text-gray-700">Thẻ</label>
              {album.status === 'published' ? (
                <button
                  type="button"
                  onClick={askForSuggestions}
                  disabled={asking}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-50 px-3 py-1.5 text-sm font-semibold text-blue-700 hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Sparkles size={15} aria-hidden />
                  {asking ? 'AI đang xem ảnh…' : 'Gợi ý bằng AI'}
                </button>
              ) : (
                <span className="text-sm text-gray-500">Xuất bản xong mới gợi ý được bằng AI</span>
              )}
            </div>
            {loadingData ? (
              <p className="text-sm text-gray-500">Đang tải thẻ...</p>
            ) : tags.length === 0 ? (
              <p className="text-sm text-gray-500">
                Chưa có thẻ.{' '}
                <Link href="/admin/tags" className="text-blue-600 hover:underline">
                  Tạo thẻ mới
                </Link>
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {tags.map(tag => {
                  const isSelected = formData.tagSlugs?.includes(tag.slug)
                  return (
                    <button
                      key={tag.id}
                      type="button"
                      aria-pressed={!!isSelected}
                      onClick={() => toggleTag(tag.slug)}
                      className={`rounded-full px-3 py-1.5 text-sm font-medium transition-colors ${
                        isSelected ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                      }`}
                    >
                      {tag.name}
                    </button>
                  )
                })}
              </div>
            )}
            <div role="status" className="text-sm">
              {suggestions &&
                ('error' in suggestions ? (
                  <p className="mt-3 text-red-700">{suggestions.error}</p>
                ) : suggestions.tags.length + suggestions.categories.length === 0 ? (
                  <p className="mt-3 text-gray-600">AI không thấy thiếu thẻ hay danh mục nào.</p>
                ) : (
                  <div className="mt-3 space-y-3 rounded-lg border border-blue-200 bg-blue-50 p-4">
                    <p className="text-gray-700">
                      AI thấy bộ ảnh này có thể còn thiếu các nhãn dưới đây. Bấm để chọn, rồi bấm Lưu thay đổi.
                    </p>
                    {renderSuggestions(
                      'Thẻ',
                      suggestions.tags,
                      tag => formData.tagSlugs.includes(tag.slug),
                      tag => toggleTag(tag.slug)
                    )}
                    {renderSuggestions(
                      'Danh mục',
                      suggestions.categories,
                      cat => formData.categoryIds.includes(cat.id),
                      toggleSuggestedCategory
                    )}
                  </div>
                ))}
            </div>
          </div>

          {/* Status */}
          <div>
            <label className="mb-2 block text-sm font-medium text-gray-700">Trạng thái</label>
            <div className="flex gap-4">
              <label className="flex items-center">
                <input
                  type="radio"
                  value="draft"
                  checked={formData.status === 'draft'}
                  onChange={e => setFormData(current => ({ ...current, status: e.target.value as any }))}
                  className="mr-2"
                />
                <span>Nháp</span>
              </label>
              <label className="flex items-center">
                <input
                  type="radio"
                  value="published"
                  checked={formData.status === 'published'}
                  onChange={e => setFormData(current => ({ ...current, status: e.target.value as any }))}
                  className="mr-2"
                />
                <span>Đã xuất bản</span>
              </label>
            </div>
          </div>

          {/* Featured */}
          <div>
            <label className="flex items-center">
              <input
                type="checkbox"
                checked={formData.isFeatured}
                onChange={e => setFormData(current => ({ ...current, isFeatured: e.target.checked }))}
                className="mr-2 rounded"
              />
              <span className="text-sm font-medium text-gray-700">Nổi bật (hiển thị ưu tiên trên trang chủ)</span>
            </label>
          </div>

          {/* SEO Section */}
          <div className="border-t pt-6">
            <h3 className="mb-4 text-lg font-semibold">Cài đặt SEO (Không bắt buộc)</h3>

            <div className="space-y-4">
              <div>
                <label className="mb-2 block text-sm font-medium text-gray-700">Tiêu đề SEO</label>
                <input
                  type="text"
                  value={formData.metaTitle}
                  onChange={e => setFormData(current => ({ ...current, metaTitle: e.target.value }))}
                  className="w-full rounded-lg border border-gray-300 px-4 py-2 focus:border-transparent focus:ring-2 focus:ring-blue-500"
                  placeholder="Nàng Sen - Bộ ảnh làm đẹp | NDTStudio"
                />
              </div>

              <div>
                <label className="mb-2 block text-sm font-medium text-gray-700">Mô tả SEO</label>
                <textarea
                  value={formData.metaDescription}
                  onChange={e => setFormData(current => ({ ...current, metaDescription: e.target.value }))}
                  rows={3}
                  className="w-full rounded-lg border border-gray-300 px-4 py-2 focus:border-transparent focus:ring-2 focus:ring-blue-500"
                  placeholder="Khám phá bộ ảnh đẹp với chủ đề hoa sen tại NDTStudio..."
                />
              </div>
            </div>
          </div>

          {labelConflict && (
            <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
              <p className="font-medium">Thẻ hoặc danh mục đã thay đổi ở nơi khác. Bộ ảnh chưa được lưu.</p>
              <p className="mt-1">
                Tải lại để xem phân loại mới nhất. Bạn cần chọn lại các thẻ và danh mục vừa sửa. Nội dung khác vẫn được
                giữ.
              </p>
              <button
                type="button"
                disabled={loading}
                onClick={reloadClassification}
                className="mt-3 rounded-md border border-amber-700 px-3 py-2 font-medium disabled:opacity-50"
              >
                Tải lại thẻ và danh mục
              </button>
            </div>
          )}
          {/* Actions */}
          <div className="flex flex-wrap items-center justify-between gap-4 border-t pt-6">
            <div className="flex gap-4">
              <button
                type="submit"
                disabled={loading || deleting}
                className="rounded-lg bg-blue-600 px-6 py-3 font-medium text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {loading ? 'Đang lưu...' : 'Lưu thay đổi'}
              </button>
              <Link
                href={getAdminAlbumDetailHref(album.slug, listContext)}
                className="rounded-lg border border-gray-300 px-6 py-3 font-medium transition-colors hover:bg-gray-50"
              >
                Hủy
              </Link>
            </div>

            <button
              type="button"
              onClick={requestDeleteAlbum}
              disabled={loading || deleting}
              className="inline-flex items-center gap-2 rounded-lg border border-red-300 px-4 py-3 font-medium text-red-600 transition-colors hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Trash2 size={18} />
              {deleting ? 'Đang xóa...' : 'Xóa bộ ảnh'}
            </button>
          </div>
        </div>
      </form>
      <ConfirmDialog
        open={deleteConfirmOpen}
        title="Xóa bộ ảnh?"
        description={
          <>
            Xóa bộ ảnh <strong>&quot;{album.title}&quot;</strong>? Hành động này không thể hoàn tác.
          </>
        }
        confirmLabel="Xóa bộ ảnh"
        isPending={deleting}
        onClose={() => setDeleteConfirmOpen(false)}
        onConfirm={handleConfirmDeleteAlbum}
      />
    </div>
  )
}
