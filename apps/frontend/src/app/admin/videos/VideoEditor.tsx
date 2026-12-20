'use client'

import { useEffect, useState } from 'react'
import { Dialog, DialogPanel, DialogTitle } from '@headlessui/react'
import { Film, X } from 'lucide-react'
import { uploadVideoAsset, type Video, type VideoCatalog } from '@/lib/api/videos'
import AlbumPicker from '../homepage/AlbumPicker'
import type { HomepageCollectionAlbum } from '@/lib/api/homepage-collection'
import { useDebouncedValue } from '../hooks'
import { CoverPreview, TikTokPreview } from './MediaPreview'
import { getAdminErrorMessage } from '../error-message'

const field =
  'mt-1 block min-h-11 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal focus:border-blue-500'
const languages = [
  ['en', 'English'],
  ['ru', 'Русский'],
  ['zh-Hans', '简体中文'],
  ['zh-Hant', '繁體中文']
]

function usePreview(file?: File) {
  const [preview, setPreview] = useState<{ file: File; url: string }>()
  useEffect(() => {
    if (!file) return
    const objectUrl = URL.createObjectURL(file)
    setPreview({ file, url: objectUrl })
    return () => URL.revokeObjectURL(objectUrl)
  }, [file])
  return file && preview?.file === file ? preview.url : undefined
}

type Props = {
  video: Video
  catalog: VideoCatalog
  busy: boolean
  onClose: () => void
  onSave: (video: Video) => Promise<void>
}

export default function VideoEditor({ video, catalog, busy, onClose, onSave }: Props) {
  const [draft, setDraft] = useState(video)
  const [selectedAlbum, setSelectedAlbum] = useState<HomepageCollectionAlbum | null>(null)
  function selectAlbum(album: HomepageCollectionAlbum | null) {
    setSelectedAlbum(album)
    patch({ albumSlug: album?.slug })
  }
  const [mp4, setMp4] = useState(Boolean(video.videoKey))
  const [clip, setClip] = useState<File>()
  const [cover, setCover] = useState<File>()
  const [error, setError] = useState('')
  const [progress, setProgress] = useState('')
  const [language, setLanguage] = useState('en')
  const locked = busy || !!progress
  const current = draft.translations?.[language] ?? { title: '', description: '' }
  const localClip = usePreview(clip)
  const videoSrc = clip ? localClip : draft.videoUrl
  const localCover = usePreview(cover)
  const link = draft.tiktokUrl?.trim().split(/[?#]/)[0].replace(/\/$/, '') ?? ''
  const postId = link.match(/^https:\/\/(?:www\.)?tiktok\.com\/@[\w.]+\/(?:video|photo)\/(\d{10,24})$/)?.[1]
  const patch = (changes: Partial<Video>) => setDraft(previous => ({ ...previous, ...changes }))
  const stableLink = useDebouncedValue(!mp4 && postId ? link : '', 450)
  const lookup = stableLink && stableLink === link && !mp4 ? stableLink : undefined
  const manual = Boolean(cover || draft.posterKey)
  const auto = mp4
    ? draft.autoPosterUrl ?? (!draft.posterKey ? draft.posterUrl : undefined)
    : link === video.tiktokUrl
      ? video.autoPosterUrl ?? (!video.posterKey ? video.posterUrl : undefined)
      : undefined
  const poster = manual ? (cover ? localCover : draft.posterUrl) : auto

  function changeSource(useMp4: boolean, tiktokUrl?: string) {
    setMp4(useMp4)
    setClip(undefined)
    setCover(undefined)
    setError('')
    patch({
      tiktokUrl,
      videoKey: undefined,
      videoUrl: undefined,
      posterKey: undefined,
      posterUrl: undefined,
      autoPosterUrl: tiktokUrl === video.tiktokUrl && !useMp4 ? video.autoPosterUrl : undefined,
      duration: undefined
    })
  }

  function translate(changes: Partial<typeof current>) {
    const translations = { ...draft.translations, [language]: { ...current, ...changes } }
    if (!translations[language].title && !translations[language].description) delete translations[language]
    patch({ translations })
  }

  async function submit() {
    if (locked) return
    if (!draft.title.trim()) return setError('Hãy nhập tiêu đề.')
    if (mp4 && !clip && !draft.videoKey) return setError('Hãy chọn một tệp MP4.')
    if (!mp4 && !postId)
      return setError('Dùng liên kết đầy đủ https://www.tiktok.com/@tentaikhoan/video/… hoặc /photo/…')
    if (
      !mp4 &&
      catalog.videos.some(
        v =>
          v.id !== draft.id &&
          v.tiktokUrl
            ?.split(/[?#]/)[0]
            .replace(/\/$/, '')
            .endsWith('/' + postId)
      )
    )
      return setError('Bài TikTok này đã có trong thư viện.')
    if (Object.values(draft.translations ?? {}).some(t => !t.title.trim()))
      return setError('Hãy điền tiêu đề cho từng bản dịch đã nhập.')
    setError('')
    const next = { ...draft, title: draft.title.trim(), description: draft.description.trim() }
    try {
      if (mp4) {
        delete next.tiktokUrl
        if (clip) {
          setProgress('Đang xử lý video…')
          const result = await uploadVideoAsset(clip)
          next.videoKey = result.key
          next.videoUrl = result.url
          patch({ videoKey: result.key, videoUrl: result.url, autoPosterUrl: result.autoPosterUrl })
          setClip(undefined)
        }
      } else {
        next.tiktokUrl = link
        delete next.videoKey
        delete next.videoUrl
        delete next.duration
      }
      if (cover) {
        setProgress('Đang tải ảnh bìa…')
        const result = await uploadVideoAsset(cover)
        next.posterKey = result.key
        next.posterUrl = result.url
        patch({ posterKey: result.key, posterUrl: result.url })
        setCover(undefined)
      }
      await onSave(next)
    } catch (cause) {
      setError(getAdminErrorMessage(cause, 'Không thể tải tệp. Hãy kiểm tra định dạng và dung lượng.'))
    } finally {
      setProgress('')
    }
  }

  function selectFile(file: File, isVideo: boolean) {
    const max = isVideo ? 80 : 8
    if (
      !(isVideo ? file.type === 'video/mp4' : ['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) ||
      !file.size ||
      file.size > max * 1024 ** 2
    ) {
      setError(`Định dạng không đúng hoặc dung lượng vượt quá ${max} MB.`)
      return
    }
    setError('')
    if (isVideo) {
      changeSource(true)
      setClip(file)
    } else setCover(file)
  }

  return (
    <Dialog
      open
      onClose={() => {
        if (!locked) onClose()
      }}
      className="relative z-40"
    >
      <div className="fixed inset-0 bg-gray-950/50" aria-hidden="true" />
      <div className="fixed inset-0 overflow-y-auto p-3 sm:p-8">
        <DialogPanel className="mx-auto max-w-4xl rounded-2xl bg-white text-gray-900 [color-scheme:light] shadow-xl">
          <form
            onSubmit={event => {
              event.preventDefault()
              void submit()
            }}
          >
            <header className="flex items-center justify-between border-b border-gray-100 px-5 py-4">
              <DialogTitle className="text-xl font-semibold">
                {catalog.videos.some(v => v.id === video.id) ? 'Chỉnh sửa video' : 'Thêm video'}
              </DialogTitle>
              <button
                type="button"
                disabled={locked}
                onClick={onClose}
                aria-label="Đóng"
                className="rounded-lg p-2 hover:bg-gray-100"
              >
                <X size={19} />
              </button>
            </header>
            <fieldset
              disabled={locked}
              className="grid min-w-0 gap-6 p-5 text-sm font-medium sm:grid-cols-[1fr_260px] lg:grid-cols-[1fr_320px]"
            >
              <div className="min-w-0 space-y-4">
                <div className="flex rounded-xl bg-gray-100 p-1">
                  {['TikTok', 'Tệp MP4'].map((name, i) => (
                    <button
                      key={name}
                      type="button"
                      aria-pressed={mp4 === Boolean(i)}
                      onClick={() => {
                        if (mp4 !== Boolean(i)) changeSource(Boolean(i))
                      }}
                      className="flex-1 rounded-lg py-2 aria-pressed:bg-white aria-pressed:shadow-sm"
                    >
                      {name}
                    </button>
                  ))}
                </div>
                {mp4 ? (
                  <label className="block">
                    Video MP4 · tối đa 80 MB
                    <input
                      type="file"
                      accept="video/mp4"
                      className={field}
                      onChange={e => {
                        if (e.target.files?.[0]) selectFile(e.target.files[0], true)
                        e.target.value = ''
                      }}
                    />
                    {clip && <span className="block truncate text-xs">{clip.name}</span>}
                  </label>
                ) : (
                  <label className="block">
                    Liên kết TikTok
                    <input
                      className={field}
                      type="url"
                      value={draft.tiktokUrl ?? ''}
                      placeholder="https://www.tiktok.com/@studio/video/…"
                      required
                      onChange={e => {
                        const value = e.target.value
                        if (postId && value.trim().split(/[?#]/)[0].replace(/\/$/, '') !== link)
                          changeSource(false, value)
                        else patch({ tiktokUrl: value })
                      }}
                    />
                  </label>
                )}
                <label className="block">
                  Tiêu đề
                  <input
                    className={field}
                    required
                    maxLength={150}
                    value={draft.title}
                    onChange={e => patch({ title: e.target.value })}
                  />
                </label>
                <label className="block">
                  Mô tả
                  <textarea
                    className={field}
                    rows={2}
                    maxLength={1000}
                    value={draft.description}
                    onChange={e => patch({ description: e.target.value })}
                  />
                </label>
                <label className="block">
                  Danh mục
                  <select
                    className={field}
                    required
                    value={draft.category}
                    onChange={e => patch({ category: e.target.value })}
                  >
                    {catalog.categories.map(c => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </label>
                <div className="space-y-1">
                  <p>Bộ ảnh liên quan</p>
                  {draft.albumSlug && (
                    <div className="flex justify-between gap-2 rounded bg-blue-50 p-2 text-blue-800">
                      <span className="truncate">{draft.albumSlug}</span>
                      <button type="button" disabled={locked} onClick={() => selectAlbum(null)}>
                        Bỏ
                      </button>
                    </div>
                  )}
                  <AlbumPicker
                    disabled={locked}
                    selected={selectedAlbum}
                    slots={[null, null, null]}
                    index={0}
                    onChange={selectAlbum}
                  />
                </div>
                <details className="space-y-2">
                  <summary className="cursor-pointer text-blue-700">Bản dịch tùy chọn</summary>
                  <select
                    aria-label="Ngôn ngữ"
                    className={field}
                    value={language}
                    onChange={e => setLanguage(e.target.value)}
                  >
                    {languages.map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                  <input
                    aria-label="Tiêu đề bản dịch"
                    className={field}
                    maxLength={150}
                    placeholder="Tiêu đề"
                    value={current.title}
                    onChange={e => translate({ title: e.target.value })}
                  />
                  <textarea
                    aria-label="Mô tả bản dịch"
                    className={field}
                    maxLength={1000}
                    placeholder="Mô tả"
                    value={current.description}
                    onChange={e => translate({ description: e.target.value })}
                  />
                </details>
              </div>
              <div className="min-w-0 space-y-4">
                <div className="mx-auto max-w-80 space-y-2">
                  {mp4 && videoSrc ? (
                    <video
                      className="aspect-[9/16] w-full rounded-xl bg-gray-950 object-contain"
                      controls
                      playsInline
                      preload="metadata"
                      poster={poster}
                      src={videoSrc}
                      onLoadedMetadata={e => {
                        if (clip && Number.isFinite(e.currentTarget.duration))
                          patch({ duration: Math.ceil(e.currentTarget.duration) })
                      }}
                    />
                  ) : lookup && postId ? (
                    <TikTokPreview key={lookup} id={postId} link={lookup} />
                  ) : (
                    <div className="grid min-h-32 place-items-center rounded-xl bg-gray-100 text-gray-500">
                      <Film size={32} />
                      <p>{mp4 ? 'Chọn tệp MP4 để xem trước' : 'Dán liên kết TikTok để xem trước'}</p>
                    </div>
                  )}
                </div>
                <CoverPreview
                  key={poster || localClip || lookup || 'empty'}
                  video={draft}
                  src={poster}
                  manual={manual}
                  localClip={manual ? undefined : localClip}
                  lookup={manual ? undefined : lookup}
                />
                <label className="block">
                  Ảnh bìa 9∶16 · tối đa 8 MB
                  <input
                    className={field}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={e => {
                      if (e.target.files?.[0]) selectFile(e.target.files[0], false)
                      e.target.value = ''
                    }}
                  />
                </label>
                {manual && (
                  <button
                    className="text-red-600"
                    type="button"
                    onClick={() => {
                      setCover(undefined)
                      patch({ posterKey: undefined, posterUrl: undefined })
                    }}
                  >
                    Dùng ảnh bìa tự động
                  </button>
                )}
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={draft.featured}
                    onChange={e => patch({ featured: e.target.checked })}
                  />
                  Ghim nổi bật
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={draft.published}
                    onChange={e => patch({ published: e.target.checked })}
                  />
                  Công khai
                </label>
              </div>
            </fieldset>
            <footer className="sticky bottom-0 flex flex-wrap items-center justify-end gap-3 rounded-b-2xl border-t border-gray-100 bg-white px-5 py-4 text-sm">
              {error && (
                <p role="alert" className="w-full text-red-600">
                  {error}
                </p>
              )}
              <button type="button" className="px-4 py-2" disabled={locked} onClick={onClose}>
                Hủy
              </button>
              <button
                disabled={locked}
                className="min-h-11 rounded-lg bg-blue-600 px-4 font-medium text-white disabled:opacity-60"
              >
                {progress || (busy ? 'Đang lưu…' : draft.published ? 'Lưu và công khai' : 'Lưu bản nháp')}
              </button>
            </footer>
          </form>
        </DialogPanel>
      </div>
    </Dialog>
  )
}
