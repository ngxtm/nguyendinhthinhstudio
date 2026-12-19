'use client'

import { useRef, useState } from 'react'
import { ArrowDown, ArrowUp, ExternalLink, Film, GripVertical, Pencil, Plus, Star, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { getAdminVideos, saveVideos, type Video, type VideoCatalog } from '@/lib/api/videos'
import { getAdminErrorMessage } from '../error-message'
import { useAbortableEffect } from '../hooks'
import VideoEditor from './VideoEditor'

const button =
  'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-gray-200 bg-white px-3 text-sm font-medium hover:bg-gray-50 disabled:opacity-40'
const icon = 'inline-grid size-10 place-items-center rounded-lg text-gray-600 hover:bg-gray-100 disabled:opacity-30'

export default function VideosPage() {
  const [catalog, setCatalog] = useState<VideoCatalog>()
  const [editing, setEditing] = useState<Video>()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [manage, setManage] = useState(false)
  const [category, setCategory] = useState('')
  const [original, setOriginal] = useState('')
  const dragged = useRef<number | null>(null)

  useAbortableEffect(
    signal => {
      setError('')
      getAdminVideos()
        .then(data => {
          if (!signal.aborted) setCatalog(data)
        })
        .catch(cause => {
          if (!signal.aborted) setError(getAdminErrorMessage(cause, 'Không tải được danh sách video.'))
        })
    },
    [retry]
  )

  if (!catalog)
    return error ? (
      <div role="alert">
        {error}{' '}
        <button className={button} onClick={() => setRetry(retry + 1)}>
          Thử lại
        </button>
      </div>
    ) : (
      <p role="status">Đang tải video…</p>
    )

  const { videos, categories, version } = catalog

  async function save(next: Video[], groups = categories) {
    if (saving) return false
    setSaving(true)
    try {
      setCatalog(await saveVideos({ videos: next, categories: groups, version }))
      toast.success('Đã lưu thay đổi')
      return true
    } catch (cause) {
      toast.error(getAdminErrorMessage(cause, 'Không lưu được. Hãy tải lại trang nếu dữ liệu đã thay đổi.'))
      return false
    } finally {
      setSaving(false)
    }
  }

  function move(from: number, to: number) {
    if (from === to || from < 0 || to < 0 || to >= videos.length || saving) return
    const next = [...videos]
    next.splice(to, 0, ...next.splice(from, 1))
    void save(next)
  }

  function resetCategory() {
    setOriginal('')
    setCategory('')
  }

  async function changeCategory() {
    const name = category.trim()
    if (!name || categories.some(c => c !== original && c.toLowerCase() === name.toLowerCase())) {
      toast.error('Tên danh mục trống hoặc đã tồn tại.')
      return
    }
    const groups = original ? categories.map(c => (c === original ? name : c)) : [...categories, name]
    const next = videos.map(v => (v.category === original ? { ...v, category: name } : v))
    if (await save(next, groups)) resetCategory()
  }

  return (
    <div className="mx-auto max-w-6xl">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold">Video</h1>
          <p className="mt-1 text-sm text-gray-600">
            {videos.filter(v => v.published).length} công khai · {videos.filter(v => !v.published).length} bản nháp ·{' '}
            {categories.length} danh mục
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a href="/video" target="_blank" rel="noreferrer" className={button}>
            Xem trang <ExternalLink size={15} />
          </a>
          <button
            className={button}
            aria-expanded={manage}
            onClick={() => {
              resetCategory()
              setManage(!manage)
            }}
          >
            Danh mục
          </button>
          <button
            disabled={saving}
            className="flex min-h-10 items-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700"
            onClick={() => {
              if (!categories.length) {
                setManage(true)
                toast.info('Thêm một danh mục trước khi tạo video.')
                return
              }
              setEditing({
                id: crypto.randomUUID(),
                title: '',
                description: '',
                category: categories[0],
                featured: false,
                published: false
              })
            }}
          >
            <Plus size={17} /> Thêm video
          </button>
        </div>
      </header>

      {manage && (
        <fieldset disabled={saving} className="mb-6 rounded-xl border border-gray-200 bg-white p-5">
          <h2 className="mb-3 font-semibold">Danh mục video</h2>
          <form
            onSubmit={e => {
              e.preventDefault()
              void changeCategory()
            }}
            className="flex flex-wrap gap-2"
          >
            <input
              value={category}
              onChange={e => setCategory(e.target.value)}
              aria-label="Tên danh mục"
              required
              maxLength={60}
              className="min-w-0 rounded-lg border border-gray-300 px-3 py-2 text-sm"
              placeholder="Tên danh mục"
            />
            <button className={button}>{original ? 'Đổi tên' : 'Thêm danh mục'}</button>
            {original && (
              <button type="button" className={button} onClick={resetCategory}>
                Hủy
              </button>
            )}
          </form>
          <div className="mt-4 flex flex-wrap gap-2">
            {categories.map(c => {
              const count = videos.filter(v => v.category === c).length
              return (
                <div key={c} className="flex items-center rounded-lg bg-gray-50 pl-3 text-sm">
                  {c} ({count})
                  <button
                    className={icon}
                    aria-label={`Đổi tên ${c}`}
                    onClick={() => {
                      setOriginal(c)
                      setCategory(c)
                    }}
                  >
                    <Pencil size={15} />
                  </button>
                  <button
                    disabled={!!count}
                    title={count ? 'Chuyển video sang danh mục khác trước khi xóa' : 'Xóa'}
                    aria-label={`Xóa ${c}`}
                    className={icon}
                    onClick={async () => {
                      if (
                        confirm(`Xóa danh mục “${c}”?`) &&
                        (await save(
                          videos,
                          categories.filter(name => name !== c)
                        ))
                      )
                        resetCategory()
                    }}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              )
            })}
          </div>
        </fieldset>
      )}

      <section className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm" aria-busy={saving}>
        <div className="border-b border-gray-100 px-5 py-4 text-sm text-gray-600" role="status">
          {saving ? 'Đang lưu…' : 'Kéo để sắp xếp hoặc dùng mũi tên. Video nổi bật được ưu tiên hiển thị.'}
        </div>
        {!videos.length && <p className="p-10 text-center text-gray-500">Chưa có video. Hãy thêm video đầu tiên.</p>}
        <ol className="divide-y divide-gray-100">
          {videos.map((video, i) => (
            <li
              key={video.id}
              className="flex flex-wrap items-center gap-3 p-4 sm:flex-nowrap"
              onDragOver={e => {
                if (dragged.current !== null) e.preventDefault()
              }}
              onDrop={e => {
                e.preventDefault()
                if (dragged.current !== null) move(dragged.current, i)
                dragged.current = null
              }}
            >
              <span
                className="hidden cursor-grab p-1 text-gray-400 sm:block"
                draggable={!saving}
                onDragStart={e => {
                  dragged.current = i
                  e.dataTransfer.setData('text/plain', video.id)
                }}
                onDragEnd={() => {
                  dragged.current = null
                }}
              >
                <GripVertical size={19} />
              </span>
              <div className="grid h-20 w-14 shrink-0 place-items-center overflow-hidden rounded-lg bg-gray-100 text-gray-400">
                {video.posterUrl ? (
                  <img src={video.posterUrl} alt="" loading="lazy" className="h-full w-full object-cover" />
                ) : (
                  <Film size={22} />
                )}
              </div>
              <div className="min-w-0 flex-1 basis-1/2 sm:basis-0">
                <div className="flex items-center gap-2 font-semibold">
                  {video.featured && (
                    <Star aria-label="Nổi bật" className="shrink-0 fill-amber-400 text-amber-400" size={15} />
                  )}
                  <span className="truncate">{video.title}</span>
                </div>
                <p className="mt-1 text-sm text-gray-500">
                  {video.category} · {video.tiktokUrl ? 'TikTok' : 'MP4'}
                </p>
              </div>
              <fieldset disabled={saving} className="flex w-full flex-wrap items-center justify-end sm:w-auto">
                <button
                  className={`mr-auto rounded-full px-3 py-2 text-xs font-semibold sm:mr-3 ${video.published ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-600'}`}
                  title={video.published ? 'Ẩn video' : 'Công khai video'}
                  onClick={() => {
                    if (confirm(`${video.published ? 'Ẩn' : 'Công khai'} “${video.title}”?`))
                      void save(videos.map(v => (v.id === video.id ? { ...v, published: !v.published } : v)))
                  }}
                >
                  {video.published ? 'Công khai' : 'Bản nháp'}
                </button>
                <button
                  className={icon}
                  aria-label={`Đưa lên ${video.title}`}
                  disabled={i === 0}
                  onClick={() => move(i, i - 1)}
                >
                  <ArrowUp size={17} />
                </button>
                <button
                  className={icon}
                  aria-label={`Đưa xuống ${video.title}`}
                  disabled={i === videos.length - 1}
                  onClick={() => move(i, i + 1)}
                >
                  <ArrowDown size={17} />
                </button>
                <button className={icon} aria-label={`Sửa ${video.title}`} onClick={() => setEditing(video)}>
                  <Pencil size={17} />
                </button>
                <button
                  className={icon}
                  aria-label={`Xóa ${video.title}`}
                  onClick={() => {
                    if (confirm(`Xóa “${video.title}” khỏi danh sách video?`))
                      void save(videos.filter(v => v.id !== video.id))
                  }}
                >
                  <Trash2 size={17} className="text-red-600" />
                </button>
              </fieldset>
            </li>
          ))}
        </ol>
      </section>
      {editing && (
        <VideoEditor
          video={editing}
          catalog={catalog}
          busy={saving}
          onClose={() => setEditing(undefined)}
          onSave={async item => {
            const next = videos.some(v => v.id === item.id)
              ? videos.map(v => (v.id === item.id ? item : v))
              : [item, ...videos]
            if (await save(next)) setEditing(undefined)
          }}
        />
      )}
    </div>
  )
}
