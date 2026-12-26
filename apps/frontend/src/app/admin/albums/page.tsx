/**
 * Albums List Page
 * Hiển thị danh sách albums với actions
 */

'use client'

import { useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import ConfirmDialog from '../components/ConfirmDialog'
import Dialog, { primary, secondary } from '../ai-suggestions/Dialog'
import { getAdminErrorMessage } from '../error-message'
import Link from 'next/link'
import { Plus, Edit, Trash2, Eye, Star, Search, X } from 'lucide-react'
import { toast } from 'sonner'
import {
  listAlbums,
  bulkTagAlbums,
  deleteAlbum,
  toggleFeatured,
  getCategories,
  getTags,
  normalizeAlbumTags,
  type Album,
  type BulkTagAction,
  type Category,
  type PaginatedResponse,
  type Tag
} from '@/lib/api'
import { formatFullCount } from '@/lib/format'
import { useAbortableEffect, useDebouncedValue } from '../hooks'
import {
  getAdminAlbumDetailHref,
  getAdminAlbumListHref,
  parseAdminAlbumListContext,
  type AdminAlbumListContext,
  type AlbumFilter
} from './list-context'

export default function AlbumsPage() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const [listContext, setListContext] = useState(() => parseAdminAlbumListContext(searchParams))
  const { page, filter, search: searchTerm, category, tag, untagged } = listContext
  const [albums, setAlbums] = useState<Album[]>([])
  const [loading, setLoading] = useState(true)
  const [labels, setLabels] = useState<FilterLabels>({ categories: [], tags: [] })
  const [pagination, setPagination] = useState<PaginatedResponse<Album>['pagination']>({
    hasMore: false,
    nextCursor: null,
    limit: 24,
    page: 1,
    total: 0,
    totalPages: 0
  })

  const [selected, setSelected] = useState<string[]>([])
  const chosen = albums.filter(album => selected.includes(album.id))
  const [tagAction, setTagAction] = useState<BulkTagAction | null>(null)
  const [tagResult, setTagResult] = useState<TagResult | null>(null)
  const [isUndoing, setIsUndoing] = useState(false)
  const [reloads, setReloads] = useState(0)

  const debouncedSearch = useDebouncedValue(searchTerm, 300)
  const trimmedSearch = debouncedSearch.trim()

  useAbortableEffect(
    signal => {
      async function loadAlbums() {
        try {
          setLoading(true)
          const response = await listAlbums(
            {
              status: filter === 'all' ? undefined : filter,
              limit: 24,
              page: page,
              category,
              tag,
              untagged,
              search: trimmedSearch ? trimmedSearch : undefined
            },
            { signal, admin: true }
          )

          if (!signal.aborted) {
            // Labelling a whole last page can leave that page without albums.
            if (page > 1 && response.data.length === 0) {
              changeList({ page: response.pagination.totalPages || 1 })
              return
            }
            setAlbums(response.data)
            setPagination(response.pagination)
          }
        } catch (error: any) {
          if (signal.aborted) {
            return
          }

          const isAbortError =
            error?.name === 'AbortError' || (error instanceof DOMException && error.name === 'AbortError')
          if (isAbortError) {
            return
          }

          console.error('Failed to load albums:', error)
          toast.error('Không thể tải danh sách bộ ảnh')
        } finally {
          if (!signal.aborted) {
            setLoading(false)
          }
        }
      }

      loadAlbums()
    },
    [filter, trimmedSearch, page, category, tag, untagged, reloads]
  )

  useAbortableEffect(signal => {
    Promise.all([getCategories(true), getTags(true)])
      .then(([categories, tags]) => {
        if (!signal.aborted) setLabels({ categories, tags })
      })
      .catch(error => {
        if (signal.aborted) return
        console.error('Failed to load filter labels:', error)
        toast.error('Không thể tải danh mục và thẻ để lọc')
      })
  }, [])

  const hasFilter = Boolean(filter !== 'all' || trimmedSearch || category || tag || untagged)
  const [deleteCandidate, setDeleteCandidate] = useState<Album | null>(null)
  const [isDeletePending, setIsDeletePending] = useState(false)

  // Every change except turning the page starts again at page 1.
  const changeList = (change: Partial<AdminAlbumListContext>) => {
    const next = { ...listContext, page: 1, ...change }
    setListContext(next)
    // Never change albums that are no longer on the screen.
    setSelected([])
    router.replace(getAdminAlbumListHref(next), { scroll: false })
  }

  const clearFilters = () => {
    changeList({ filter: 'all', search: '', category: undefined, tag: undefined, untagged: undefined })
  }

  const finishTagChange = (result: TagResult) => {
    setTagAction(null)
    setSelected([])
    setTagResult(result)
    setReloads(count => count + 1)
  }

  const undoTagChange = async ({ action, tag, albumIds }: TagChange) => {
    const reverse = action === 'add' ? 'remove' : 'add'
    setIsUndoing(true)
    try {
      const { changedIds } = await bulkTagAlbums({ action: reverse, tagId: tag.id, albumIds })
      const done = reverse === 'add' ? `thêm lại ${tag.name} cho` : `gỡ ${tag.name} khỏi`
      finishTagChange({ message: `Đã hoàn tác: ${done} ${changedIds.length} bộ` })
    } catch (error) {
      toast.error(getAdminErrorMessage(error, 'Chưa thể hoàn tác. Vui lòng thử lại.'))
    } finally {
      setIsUndoing(false)
    }
  }

  const requestDelete = (album: Album) => {
    if (!isDeletePending) setDeleteCandidate(album)
  }

  const handleConfirmDelete = async (): Promise<void> => {
    if (!deleteCandidate || isDeletePending) return

    setIsDeletePending(true)
    try {
      await deleteAlbum(deleteCandidate.id)
      setAlbums(previous => previous.filter(album => album.id !== deleteCandidate.id))
      toast.success('Đã xóa bộ ảnh!')
      setDeleteCandidate(null)
    } catch (error) {
      console.error('Failed to delete album:', error)
      toast.error('Không thể xóa bộ ảnh')
    } finally {
      setIsDeletePending(false)
    }
  }

  const handleToggleFeatured = async (album: Album) => {
    try {
      const updated = await toggleFeatured(album.id)
      setAlbums(previous => previous.map(item => (item.id === album.id ? updated : item)))
    } catch (error) {
      console.error('Failed to toggle featured:', error)
      toast.error('Không thể cập nhật trạng thái nổi bật')
    }
  }

  return (
    <div className={chosen.length > 0 || tagResult ? 'pb-20' : undefined}>
      <AlbumsHeader />
      <AlbumsToolbar context={listContext} labels={labels} onChange={changeList} />
      <AlbumsContent
        albums={albums}
        loading={loading}
        onToggleFeatured={handleToggleFeatured}
        onDelete={requestDelete}
        hasFilter={hasFilter}
        onClearFilters={clearFilters}
        pagination={pagination}
        onPageChange={nextPage => changeList({ page: nextPage })}
        listContext={listContext}
        selected={selected}
        onSelect={setSelected}
      />
      <TagBar
        chosen={loading ? [] : chosen}
        result={tagResult}
        isUndoing={isUndoing}
        onAction={setTagAction}
        onClear={() => setSelected([])}
        onUndo={undoTagChange}
        onCloseResult={() => setTagResult(null)}
      />
      {tagAction && (
        <TagDialog
          action={tagAction}
          albums={chosen}
          tags={labels.tags}
          onClose={() => setTagAction(null)}
          onDone={finishTagChange}
        />
      )}
      <ConfirmDialog
        open={deleteCandidate !== null}
        title="Xóa bộ ảnh?"
        description={
          <>
            Xóa bộ ảnh <strong>&quot;{deleteCandidate?.title}&quot;</strong>? Hành động này không thể hoàn tác.
          </>
        }
        confirmLabel="Xóa bộ ảnh"
        isPending={isDeletePending}
        onClose={() => setDeleteCandidate(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  )
}

type TagChange = { action: BulkTagAction; tag: Tag; albumIds: string[] }
type TagResult = { message: string; undo?: TagChange }

function TagBar({
  chosen,
  result,
  isUndoing,
  onAction,
  onClear,
  onUndo,
  onCloseResult
}: {
  chosen: Album[]
  result: TagResult | null
  isUndoing: boolean
  onAction: (action: BulkTagAction) => void
  onClear: () => void
  onUndo: (change: TagChange) => void
  onCloseResult: () => void
}) {
  if (chosen.length === 0 && !result) return null
  const undo = result?.undo

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-10 flex justify-center px-4 lg:pl-68">
      <div
        role="status"
        className="pointer-events-auto flex flex-wrap items-center justify-center gap-2 rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900 shadow-lg"
      >
        {chosen.length > 0 ? (
          <>
            <span className="font-medium">Đã chọn {chosen.length} bộ</span>
            <button type="button" className={primary} disabled={isUndoing} onClick={() => onAction('add')}>
              Thêm thẻ
            </button>
            <button
              type="button"
              className={secondary}
              disabled={isUndoing || chosen.every(album => !album.tags?.length)}
              onClick={() => onAction('remove')}
            >
              Gỡ thẻ
            </button>
          </>
        ) : (
          <>
            <span className="wrap-anywhere">{result?.message}</span>
            {undo && (
              <button type="button" className={secondary} disabled={isUndoing} onClick={() => onUndo(undo)}>
                {isUndoing ? 'Đang hoàn tác…' : 'Hoàn tác'}
              </button>
            )}
          </>
        )}
        <button
          type="button"
          aria-label={chosen.length > 0 ? 'Bỏ chọn' : 'Đóng thông báo'}
          disabled={isUndoing}
          onClick={chosen.length > 0 ? onClear : onCloseResult}
          className="grid size-9 place-items-center rounded-full text-gray-500 hover:bg-gray-100"
        >
          <X size={18} />
        </button>
      </div>
    </div>
  )
}

function TagDialog({
  action,
  albums,
  tags,
  onClose,
  onDone
}: {
  action: BulkTagAction
  albums: Album[]
  tags: Tag[]
  onClose: () => void
  onDone: (result: TagResult) => void
}) {
  const [tagId, setTagId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const adding = action === 'add'
  const used = new Set(albums.flatMap(album => normalizeAlbumTags(album.tags).map(tag => tag.id)))
  const options = adding ? tags : tags.filter(tag => used.has(tag.id))
  const label = adding ? 'Thêm thẻ' : 'Gỡ thẻ'

  async function submit(event: FormEvent) {
    event.preventDefault()
    const tag = options.find(({ id }) => id === tagId)
    if (!tag || busy) return
    setBusy(true)
    setError('')
    try {
      const { changedIds } = await bulkTagAlbums({ action, tagId, albumIds: albums.map(({ id }) => id) })
      const count = changedIds.length
      const skipped = albums.length - count
      const done = adding ? `Đã thêm ${tag.name} cho ${count} bộ` : `Đã gỡ ${tag.name} khỏi ${count} bộ`
      const rest = adding ? `${skipped} bộ đã có sẵn` : `${skipped} bộ không có thẻ này`
      onDone({
        message: skipped ? `${done}, ${rest}` : done,
        undo: count ? { action, tag, albumIds: changedIds } : undefined
      })
    } catch (error) {
      setError(getAdminErrorMessage(error, 'Chưa thể lưu. Vui lòng thử lại.'))
      setBusy(false)
    }
  }

  return (
    <Dialog title={`${label} ${adding ? 'cho' : 'khỏi'} ${albums.length} bộ ảnh`} busy={busy} close={onClose}>
      <form onSubmit={submit}>
        <label className="block text-sm font-medium text-gray-700">
          Thẻ
          <select
            value={tagId}
            disabled={busy}
            onChange={event => setTagId(event.target.value)}
            className="mt-2 w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-sm text-gray-900 focus:ring-2 focus:ring-blue-300"
          >
            <option value="">Chọn thẻ</option>
            {options.map(tag => (
              <option key={tag.id} value={tag.id}>
                {tag.name}
              </option>
            ))}
          </select>
        </label>
        <p className="mt-3 text-sm leading-6 text-gray-600">Các thẻ và danh mục khác của bộ ảnh vẫn giữ nguyên.</p>
        {error && (
          <p role="alert" className="mt-3 text-sm text-red-700">
            {error}
          </p>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className={secondary} disabled={busy} onClick={onClose}>
            Hủy
          </button>
          <button type="submit" className={primary} disabled={busy || !tagId}>
            {busy ? 'Đang lưu…' : label}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

function AlbumsHeader() {
  return (
    <div className="mb-8 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
      <div>
        <h1 className="text-3xl font-bold text-gray-900">Bộ ảnh</h1>
        <p className="text-gray-600">Quản lý danh sách bộ ảnh và trạng thái hiển thị</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Link
          href="/admin/homepage"
          className="inline-flex min-h-11 items-center rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
        >
          Chọn cho trang chủ
        </Link>
        <Link
          href="/admin/albums/new"
          className="flex items-center gap-2 self-start rounded-lg bg-blue-600 px-5 py-2.5 font-medium text-white transition-colors hover:bg-blue-700"
        >
          <Plus size={18} />
          Tạo bộ ảnh mới
        </Link>
      </div>
    </div>
  )
}

type FilterLabels = { categories: Category[]; tags: Tag[] }

function AlbumsToolbar({
  context,
  labels,
  onChange
}: {
  context: AdminAlbumListContext
  labels: FilterLabels
  onChange: (change: Partial<AdminAlbumListContext>) => void
}) {
  const filters = useMemo(
    () => [
      { label: 'Tất cả', value: 'all' as AlbumFilter },
      { label: 'Đã xuất bản', value: 'published' as AlbumFilter },
      { label: 'Nháp', value: 'draft' as AlbumFilter }
    ],
    []
  )

  return (
    <div className="mb-6 flex flex-col gap-4">
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-wrap gap-2">
          {filters.map(item => (
            <FilterPill
              key={item.value}
              label={item.label}
              active={context.filter === item.value}
              onClick={() => onChange({ filter: item.value })}
            />
          ))}
        </div>
        <div className="relative w-full md:w-72">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="search"
            value={context.search}
            onChange={event => onChange({ search: event.target.value })}
            placeholder="Tìm kiếm bộ ảnh..."
            className="w-full rounded-lg border border-gray-300 bg-white py-2 pr-3 pl-9 text-sm text-gray-900 focus:border-blue-500 focus:ring-2 focus:ring-blue-200 focus:outline-none"
          />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <LabelSelect
          name="Lọc theo danh mục"
          allLabel="Tất cả danh mục"
          options={labels.categories}
          value={context.category}
          onChange={category => onChange({ category })}
        />
        <LabelSelect
          name="Lọc theo thẻ"
          allLabel="Tất cả thẻ"
          options={labels.tags}
          value={context.tag}
          onChange={tag => onChange({ tag, untagged: undefined })}
        />
        <FilterPill
          label="Chưa có thẻ"
          active={Boolean(context.untagged)}
          onClick={() => onChange({ tag: undefined, untagged: context.untagged ? undefined : true })}
        />
      </div>
    </div>
  )
}

function LabelSelect({
  name,
  allLabel,
  options,
  value,
  onChange
}: {
  name: string
  allLabel: string
  options: { id: string; name: string; slug: string }[]
  value?: string
  onChange: (slug?: string) => void
}) {
  return (
    <select
      aria-label={name}
      value={value ?? ''}
      onChange={event => onChange(event.target.value || undefined)}
      className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-blue-500 focus:ring-2 focus:ring-blue-200 focus:outline-none sm:w-56"
    >
      <option value="">{allLabel}</option>
      {/* Still loading, or the label in the address was deleted. */}
      {value && !options.some(({ slug }) => slug === value) && <option value={value}>{value}</option>}
      {options.map(option => (
        <option key={option.id} value={option.slug}>
          {option.name}
        </option>
      ))}
    </select>
  )
}

function AlbumsContent({
  albums,
  loading,
  onToggleFeatured,
  onDelete,
  hasFilter,
  onClearFilters,
  pagination,
  onPageChange,
  listContext,
  selected,
  onSelect
}: {
  albums: Album[]
  loading: boolean
  onToggleFeatured: (album: Album) => void
  onDelete: (album: Album) => void
  hasFilter: boolean
  onClearFilters: () => void
  pagination: PaginatedResponse<Album>['pagination']
  onPageChange: (page: number) => void
  listContext: AdminAlbumListContext
  selected: string[]
  onSelect: (ids: string[]) => void
}) {
  if (loading) {
    return (
      <div className="py-12 text-center">
        <p className="text-gray-500">Đang tải danh sách bộ ảnh...</p>
      </div>
    )
  }

  if (albums.length === 0) {
    return <EmptyState hasFilter={hasFilter} onClearFilters={onClearFilters} />
  }

  return (
    <div className="rounded-lg bg-white shadow">
      <div className="overflow-x-auto">
        <AlbumsTable
          albums={albums}
          onToggleFeatured={onToggleFeatured}
          onDelete={onDelete}
          listContext={listContext}
          selected={selected}
          onSelect={onSelect}
        />
      </div>
      <AlbumsPagination pagination={pagination} onPageChange={onPageChange} />
    </div>
  )
}

function AlbumsPagination({
  pagination,
  onPageChange
}: {
  pagination: PaginatedResponse<Album>['pagination']
  onPageChange: (page: number) => void
}) {
  const currentPage = pagination.page ?? 1
  const totalPages = pagination.totalPages ?? 0
  const total = pagination.total ?? 0
  const start = total === 0 ? 0 : (currentPage - 1) * pagination.limit + 1
  const end = Math.min(currentPage * pagination.limit, total)

  if (totalPages <= 1) {
    return total > 0 ? (
      <div className="border-t border-gray-200 px-6 py-4 text-sm text-gray-500">
        Đang xem {start}–{end} trên {total}
      </div>
    ) : null
  }

  return (
    <div className="flex flex-col gap-3 border-t border-gray-200 px-6 py-4 text-sm text-gray-600 sm:flex-row sm:items-center sm:justify-between">
      <span>
        Đang xem {start}–{end} trên {total}
      </span>
      <div className="flex items-center gap-1">
        <PaginationButton disabled={currentPage === 1} onClick={() => onPageChange(currentPage - 1)}>
          Trước
        </PaginationButton>
        {Array.from({ length: totalPages }, (_, index) => index + 1).map(value => (
          <PaginationButton key={value} active={value === currentPage} onClick={() => onPageChange(value)}>
            {value}
          </PaginationButton>
        ))}
        <PaginationButton disabled={currentPage === totalPages} onClick={() => onPageChange(currentPage + 1)}>
          Sau
        </PaginationButton>
      </div>
    </div>
  )
}

function PaginationButton({
  children,
  active = false,
  disabled = false,
  onClick
}: {
  children: ReactNode
  active?: boolean
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex min-h-9 items-center justify-center rounded-md px-3 transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
        active ? 'bg-blue-600 font-medium text-white' : 'text-gray-600 hover:bg-gray-100'
      }`}
    >
      {children}
    </button>
  )
}

function AlbumsTable({
  albums,
  onToggleFeatured,
  onDelete,
  listContext,
  selected,
  onSelect
}: {
  albums: Album[]
  onToggleFeatured: (album: Album) => void
  onDelete: (album: Album) => void
  listContext: AdminAlbumListContext
  selected: string[]
  onSelect: (ids: string[]) => void
}) {
  return (
    <table className="w-full min-w-[840px]">
      <thead className="border-b border-gray-200 bg-gray-50">
        <tr>
          <th className="w-10 pl-4">
            <SelectBox
              label="Chọn cả trang"
              checked={albums.every(album => selected.includes(album.id))}
              onChange={checked => onSelect(checked ? albums.map(album => album.id) : [])}
            />
          </th>
          <TableHeader>Bộ ảnh</TableHeader>
          <TableHeader>Danh mục</TableHeader>
          <TableHeader>Thẻ</TableHeader>
          <TableHeader>Trạng thái</TableHeader>
          <TableHeader>Hình ảnh</TableHeader>
          <TableHeader>Lượt xem</TableHeader>
          <TableHeader align="right">Thao tác</TableHeader>
        </tr>
      </thead>
      <tbody className="divide-y divide-gray-200">
        {albums.map(album => (
          <AlbumRow
            key={album.id}
            album={album}
            onToggleFeatured={onToggleFeatured}
            onDelete={onDelete}
            listContext={listContext}
            selected={selected.includes(album.id)}
            onSelect={checked => onSelect(checked ? [...selected, album.id] : selected.filter(id => id !== album.id))}
          />
        ))}
      </tbody>
    </table>
  )
}

function SelectBox({
  label,
  checked,
  onChange
}: {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <label className="grid size-10 cursor-pointer place-items-center">
      <input
        type="checkbox"
        aria-label={label}
        checked={checked}
        onChange={event => onChange(event.target.checked)}
        className="size-4 cursor-pointer accent-blue-600"
      />
    </label>
  )
}

function AlbumRow({
  album,
  onToggleFeatured,
  onDelete,
  listContext,
  selected,
  onSelect
}: {
  album: Album
  onToggleFeatured: (album: Album) => void
  onDelete: (album: Album) => void
  listContext: AdminAlbumListContext
  selected: boolean
  onSelect: (checked: boolean) => void
}) {
  const manualCategories = album.categories?.filter(cat => cat.source === 'manual') ?? []
  const tags = normalizeAlbumTags(album.tags)

  return (
    <tr className={selected ? 'bg-blue-50' : 'hover:bg-gray-50'}>
      <td className="w-10 pl-4">
        <SelectBox label={`Chọn ${album.title}`} checked={selected} onChange={onSelect} />
      </td>
      <td className="px-6 py-4">
        <div className="flex min-w-56 items-center gap-3">
          {album.coverImage ? (
            <img
              src={album.coverImage.thumbnailUrl}
              alt={album.title}
              className="h-12 w-12 shrink-0 rounded object-cover"
            />
          ) : (
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded bg-gray-200">
              <Eye size={20} className="text-gray-400" />
            </div>
          )}
          <div>
            <p className="font-medium text-gray-900">{album.title}</p>
            <p className="text-sm text-gray-500">/{album.slug}</p>
          </div>
        </div>
      </td>
      <td className="px-6 py-4">
        <span className="text-sm text-gray-600">
          {manualCategories.length > 0 ? manualCategories.map(cat => cat.name).join(', ') : '-'}
        </span>
      </td>
      <td className="px-6 py-4">
        <span className="text-sm text-gray-600">{tags.map(tag => tag.name).join(', ') || '-'}</span>
      </td>
      <td className="px-6 py-4">
        <StatusBadge status={album.status} />
      </td>
      <td className="px-6 py-4">
        <span className="text-sm text-gray-900">{album.imageCount}</span>
      </td>
      <td className="px-6 py-4">
        <span className="text-sm text-gray-900">{formatFullCount(album.viewCount)}</span>
      </td>
      <td className="px-6 py-4">
        <div className="flex items-center justify-end gap-2">
          <button
            onClick={() => onToggleFeatured(album)}
            className={`inline-flex items-center justify-center rounded p-2 transition-colors hover:bg-gray-100 ${
              album.isFeatured ? 'text-yellow-500' : 'text-gray-400'
            }`}
            title={album.isFeatured ? 'Đang nổi bật' : 'Chưa nổi bật'}
          >
            <Star size={18} fill={album.isFeatured ? 'currentColor' : 'none'} />
          </button>
          <Link
            href={getAdminAlbumDetailHref(album.slug, listContext)}
            className="inline-flex items-center justify-center rounded p-2 text-blue-600 transition-colors hover:bg-gray-100"
          >
            <Edit size={18} />
          </Link>
          <button
            onClick={() => onDelete(album)}
            className="inline-flex items-center justify-center rounded p-2 text-red-600 transition-colors hover:bg-gray-100"
          >
            <Trash2 size={18} />
          </button>
        </div>
      </td>
    </tr>
  )
}

function EmptyState({ hasFilter, onClearFilters }: { hasFilter: boolean; onClearFilters: () => void }) {
  return (
    <div className="rounded-lg border-2 border-dashed border-gray-300 bg-white py-12 text-center">
      <p className="mb-4 text-gray-500">{hasFilter ? 'Không có bộ ảnh nào khớp với bộ lọc.' : 'Chưa có bộ ảnh nào.'}</p>
      {hasFilter ? (
        <button
          type="button"
          onClick={onClearFilters}
          className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
        >
          Xóa bộ lọc
        </button>
      ) : (
        <Link
          href="/admin/albums/new"
          className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-white transition-colors hover:bg-blue-700"
        >
          <Plus size={16} />
          Tạo bộ ảnh đầu tiên
        </Link>
      )}
    </div>
  )
}

function TableHeader({ children, align = 'left' }: { children: ReactNode; align?: 'left' | 'right' }) {
  const alignment = align === 'right' ? 'text-right' : 'text-left'
  return (
    <th className={`px-6 py-3 text-xs font-medium tracking-wide text-gray-500 uppercase ${alignment}`}>{children}</th>
  )
}

function FilterPill({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
        active
          ? 'bg-blue-600 text-white shadow-sm'
          : 'border border-gray-200 bg-white text-gray-700 hover:border-blue-300 hover:text-blue-600'
      }`}
    >
      {label}
    </button>
  )
}

function StatusBadge({ status }: { status: string }) {
  const colors = {
    published: 'bg-green-100 text-green-800',
    draft: 'bg-gray-100 text-gray-800',
    scheduled: 'bg-blue-100 text-blue-800'
  } as const
  const labels = {
    published: 'Đã xuất bản',
    draft: 'Nháp',
    scheduled: 'Đã lên lịch'
  } as const

  const colorClass = colors[status as keyof typeof colors] ?? colors.draft
  const label = labels[status as keyof typeof labels] ?? 'Không xác định'

  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${colorClass}`}>
      {label}
    </span>
  )
}
