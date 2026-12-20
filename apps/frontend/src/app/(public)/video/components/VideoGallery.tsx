'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { ArrowUpRight, ChevronLeft, ChevronRight, Images, Pause, Play, Star, Volume2, VolumeX, X } from 'lucide-react'
import type { Video, VideoCatalog } from '@/lib/api/videos'
import { useLocalization } from '@/lib/i18n/client'
import { previewFrameScript } from '@/lib/preview-frame'

const labels = {
  vi: ['Tất cả', 'Đóng', 'Trước', 'Tiếp theo', 'Chưa có video', 'Không phát được video'],
  en: ['All', 'Close', 'Previous', 'Next', 'No videos yet', 'Unable to play video'],
  ru: ['Все', 'Закрыть', 'Назад', 'Далее', 'Пока нет видео', 'Не удалось воспроизвести видео'],
  'zh-Hant': ['全部', '關閉', '上一個', '下一個', '暫無影片', '無法播放影片'],
  'zh-Hans': ['全部', '关闭', '上一个', '下一个', '暂无视频', '无法播放视频']
}

function duration(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0')
}

function ScaledVideo({ post, title, scale }: { post: string; title: string; scale: number }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(true)
  const origin = 'https://www.tiktok.com'
  const send = (type: string) => frame.current?.contentWindow?.postMessage({ 'x-tiktok-player': true, type }, origin)
  useEffect(() => {
    function receive(event: MessageEvent) {
      if (event.source !== frame.current?.contentWindow || event.origin !== origin) return
      const { type, value } = event.data || {}
      if (type === 'onStateChange') setPlaying(value === 1)
      if (type === 'onPlayerReady') {
        send('mute')
        send('play')
      }
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [])
  // The emulated iframe's hit targets do not follow the enlarged picture.
  return (
    <>
      <iframe
        ref={frame}
        title={title}
        className="absolute top-0 left-0 max-w-none! border-0"
        style={{ width: `${100 * scale}%`, height: `${100 * scale}%` }}
        src={`${origin}/player/v1/${post}?autoplay=1&muted=1&controls=0&timestamp=0&rel=0`}
        allow="autoplay; fullscreen; picture-in-picture"
      />
      <button
        className="absolute inset-0 grid place-items-center"
        aria-label={playing ? 'Pause' : 'Play'}
        onClick={() => send(playing ? 'pause' : 'play')}
      >
        {!playing && <Play className="size-14 rounded-full bg-black/60 p-4" />}
      </button>
      <button
        className="absolute bottom-10 left-2 grid size-11 place-items-center rounded-full bg-black/60"
        aria-label={muted ? 'Unmute' : 'Mute'}
        onClick={() => {
          send(muted ? 'unMute' : 'mute')
          setMuted(!muted)
        }}
      >
        {muted ? <VolumeX /> : <Volume2 />}
      </button>
    </>
  )
}

function Media({ item, scale }: { item: Video; scale: number }) {
  const { t, locale } = useLocalization()
  const [failed, setFailed] = useState(false)
  const post = item.tiktokUrl?.match(/\/(?:photo|video)\/(\d+)/)?.[1]
  if (post) {
    if (scale > 1 && item.tiktokUrl?.includes('/video/')) {
      return <ScaledVideo post={post} title={t(item.title)} scale={scale} />
    }
    return (
      <iframe
        className="absolute top-0 left-0 max-w-none! border-0"
        style={{ width: `${100 * scale}%`, height: `${100 * scale}%` }}
        title={t(item.title)}
        src={`https://www.tiktok.com/player/v1/${post}?autoplay=1&rel=0`}
        allow="autoplay; fullscreen; picture-in-picture"
        allowFullScreen
      />
    )
  }

  return item.videoUrl && !failed ? (
    <video
      className="h-full w-full object-contain"
      src={item.videoUrl}
      poster={item.posterUrl}
      aria-label={t(item.title)}
      controls
      playsInline
      autoPlay
      onError={() => setFailed(true)}
    />
  ) : <p className="p-6 text-center" role="alert">{labels[locale][5]}</p>
}

function Viewer({ items, start, close }: { items: Video[]; start: number; close: () => void }) {
  const { locale, t } = useLocalization()
  const [, dismiss, previous, next] = labels[locale]
  const dialog = useRef<HTMLDialogElement>(null)
  const touch = useRef<{ x: number; y: number } | null>(null)
  const [index, setIndex] = useState(start)
  const item = items[index]
  const probe = useRef<HTMLIFrameElement>(null)
  const [scale, setScale] = useState(1)
  const embedded = Boolean(item.tiktokUrl)
  useEffect(() => {
    const frame = probe.current
    if (!frame || !embedded) return
    function measure(event: MessageEvent) {
      if (event.origin !== 'null' || event.source !== frame?.contentWindow || !frame) return
      const width = event.data?.previewWidth
      if (Number.isFinite(width) && width >= 100 && width <= 600) setScale(frame.clientWidth / width)
    }
    window.addEventListener('message', measure)
    frame.srcdoc = `<script>${previewFrameScript}</script>`
    return () => window.removeEventListener('message', measure)
  }, [embedded])

  useEffect(() => {
    const viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]')
    const node = dialog.current
    const screen = window.visualViewport
    if (!embedded || scale <= 1 || !viewport || !node || !screen) return
    // Edge clips isolated frames at the layout viewport even when the iframe is enlarged.
    // Keep the dialog within the visible screen while allowing the entire player to paint.
    const original = viewport.content
    function fit() {
      if (!screen || !node || !viewport || screen.scale !== 1) return
      node.style.width = `${screen.width}px`
      node.style.height = `${screen.height}px`
      const content = `width=${Math.ceil(screen.width * scale)},initial-scale=1`
      if (viewport.content !== content) viewport.content = content
    }
    fit()
    screen.addEventListener('resize', fit)
    return () => {
      screen.removeEventListener('resize', fit)
      viewport.content = original
      node.style.width = ''
      node.style.height = ''
    }
  }, [embedded, scale])
  const step = (offset: number) => setIndex(i => (i + offset + items.length) % items.length)

  useEffect(() => {
    const node = dialog.current!
    const overflow = document.body.style.overflow
    node.showModal()
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = overflow
      node.close()
    }
  }, [])

  const control = 'grid size-11 shrink-0 place-items-center rounded-full bg-white/10 text-white hover:bg-white/25 transition-colors cursor-pointer'
  return (
    <dialog
      ref={dialog}
      className="@container fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none bg-black/95 text-white backdrop:bg-black/70"
      aria-label={t(item.title)}
      onCancel={close}
      onKeyDown={event => {
        if (event.target instanceof HTMLVideoElement) return
        if (event.key === 'ArrowRight') step(1)
        if (event.key === 'ArrowLeft') step(-1)
      }}
      onTouchStart={event => {
        const point = event.touches[0]
        touch.current = { x: point.clientX, y: point.clientY }
      }}
      onTouchEnd={event => {
        if (!touch.current) return
        const dx = event.changedTouches[0].clientX - touch.current.x
        const dy = event.changedTouches[0].clientY - touch.current.y
        if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy)) step(dx < 0 ? 1 : -1)
        touch.current = null
      }}
    >
      {embedded && (
        <div className="pointer-events-none absolute size-px overflow-hidden opacity-0" aria-hidden="true">
          <iframe ref={probe} sandbox="allow-scripts" tabIndex={-1} title="Viewport" className="h-1 w-[600px] max-w-none! border-0" />
        </div>
      )}
      <div className="flex h-full flex-col items-center gap-3 p-3 @3xl:p-5" onClick={e => { if (e.target === e.currentTarget) close() }}>
        <div className="flex w-full items-center justify-between pl-3">
          <span className="text-sm tracking-widest tabular-nums">{index + 1} / {items.length}</span>
          <button aria-label={dismiss} className={control} onClick={close}><X /></button>
        </div>
        <div className="flex min-h-0 w-full flex-1 justify-center" onClick={e => { if (e.target === e.currentTarget) close() }}>
          <div className="relative grid aspect-[9/16] h-full max-w-full place-items-center overflow-hidden rounded-xl bg-black">
            <Media key={item.id} item={item} scale={scale} />
          </div>
        </div>
        <div className="flex w-full max-w-xl items-center gap-2 pb-[env(safe-area-inset-bottom)]">
          {items.length > 1 && <button className={control + ' @3xl:fixed @3xl:top-1/2 @3xl:left-8'} aria-label={previous} onClick={() => step(-1)}><ChevronLeft /></button>}
          <div aria-live="polite" className="min-w-0 flex-1 text-center">
            <h2 className="line-clamp-2 font-semibold">{t(item.title)}</h2>
            {item.description && <p className="mt-1 line-clamp-2 text-sm text-neutral-300">{t(item.description)}</p>}
            <div className="mt-2 flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs underline underline-offset-4">
              {item.tiktokUrl && <a target="_blank" rel="noopener noreferrer" href={item.tiktokUrl}>
                {t(item.tiktokUrl.includes('/photo/') ? 'Xem bộ sưu tập ảnh trên TikTok' : 'Xem video trên TikTok')}
              </a>}
              {item.albumSlug && <Link href={'/thu-vien/' + encodeURIComponent(item.albumSlug)}>{t('Thư Viện Ảnh')}</Link>}
            </div>
          </div>
          {items.length > 1 && <button className={control + ' @3xl:fixed @3xl:top-1/2 @3xl:right-8'} aria-label={next} onClick={() => step(1)}><ChevronRight /></button>}
        </div>
      </div>
    </dialog>
  )
}

const retryLabels = {
  vi: 'Không tải được video. Thử lại', en: 'Could not load videos. Retry',
  ru: 'Не удалось загрузить видео. Повторить', 'zh-Hant': '無法載入影片。重試', 'zh-Hans': '无法加载视频。重试'
}

function Poster({ item, priority }: { item: Video; priority: boolean }) {
  const [broken, setBroken] = useState(false)
  const style = 'motion-safe:transition-transform motion-safe:duration-500 group-hover:scale-105'
  if (item.posterUrl && !broken) {
    return (
      <img src={item.posterUrl} alt="" className={`absolute inset-0 !h-full w-full object-cover ${style}`}
        loading={priority ? 'eager' : 'lazy'} decoding="async" onError={() => setBroken(true)}
        ref={node => { if (node?.complete && !node.naturalWidth) setBroken(true) }} />
    )
  }
  return (
    <span aria-hidden="true" className="absolute inset-0 bg-[radial-gradient(ellipse_at_15%_10%,#bc9b89,transparent_60%),linear-gradient(140deg,#332324,#645653_50%,#221d20)]">
      <span className="absolute inset-3 border border-white/25 pt-5 text-center text-[10px] tracking-[.25em]">NDTSTUDIO</span>
    </span>
  )
}

type GalleryProps = { catalog: VideoCatalog; failed: boolean }

export default function VideoGallery({ catalog, failed }: GalleryProps) {
  const { locale, t } = useLocalization()
  const [filter, setFilter] = useState('')
  const [selection, setSelection] = useState<number | null>(null)
  const categories = catalog.categories.filter(category => catalog.videos.some(item => item.category === category))
  const items = filter ? catalog.videos.filter(item => item.category === filter) : catalog.videos

  return (
    <div className="mx-auto min-h-screen max-w-[1440px] px-4 pt-7 pb-16 md:px-8 md:pt-12 lg:px-12">
      <header className="mb-5 flex flex-col gap-4 md:mb-8 lg:flex-row lg:items-end lg:justify-between">
        <h1 className="flex items-start gap-2 text-4xl font-medium tracking-tight md:text-5xl">
          {t('Video')}<span className="mt-1 text-sm tracking-normal text-neutral-500">{catalog.videos.length}</span>
        </h1>
        {categories.length > 0 && (
          <div className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]">
            {['', ...categories].map(category => (
              <button key={category} aria-pressed={filter === category} onClick={() => setFilter(category)}
                className="shrink-0 cursor-pointer rounded-full border border-neutral-300 px-3 py-2.5 text-sm whitespace-nowrap transition-colors hover:border-current aria-pressed:border-neutral-900 aria-pressed:bg-neutral-900 aria-pressed:text-white md:px-4 dark:border-neutral-600 dark:aria-pressed:bg-white dark:aria-pressed:text-black">
                {category ? t(category) : labels[locale][0]}
              </button>
            ))}
          </div>
        )}
      </header>
      {failed ? (
        <button className="my-12 cursor-pointer underline underline-offset-4" onClick={() => window.location.reload()}>{retryLabels[locale]}</button>
      ) : items.length === 0 ? (
        <p className="my-12">{labels[locale][4]}</p>
      ) : (
        <div className="grid grid-cols-2 gap-x-3 gap-y-6 md:grid-cols-3 md:gap-x-5 md:gap-y-9 lg:grid-cols-4">
          {items.map((item, index) => {
            const photo = item.tiktokUrl?.includes('/photo/')
            const Icon = photo ? Images : Play
            return (
              <button key={item.id} onClick={() => setSelection(index)} aria-haspopup="dialog"
                className="group flex min-w-0 cursor-pointer flex-col rounded-xl text-left focus-visible:outline-offset-4">
                <span className="relative block aspect-[9/16] w-full overflow-hidden rounded-xl bg-neutral-200 text-white dark:bg-neutral-800">
                  <Poster key={item.posterUrl} item={item} priority={index < 2} />
                  <span className="absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent" />
                  {item.featured && <Star aria-label={t('FEATURED')} className="absolute top-3 right-3 size-4 fill-white drop-shadow-md" />}
                  <span className="absolute top-1/2 left-1/2 grid size-11 -translate-1/2 place-items-center rounded-full border border-white/60 bg-black/20 backdrop-blur-sm transition-all duration-300 group-hover:scale-110 group-hover:bg-white group-hover:text-black md:size-14">
                    <Icon aria-label={photo ? t('Bộ sưu tập ảnh') : t('Video')} className={photo ? 'size-5' : 'ml-0.5 size-5 fill-current'} />
                  </span>
                  <span className="absolute inset-x-3 bottom-3 flex items-center justify-between gap-1 text-xs font-medium md:inset-x-4 md:bottom-4 md:text-sm">
                    <span className="truncate">{t(item.category)}</span>
                    {!!item.duration && <span className="tabular-nums">{duration(item.duration)}</span>}
                  </span>
                </span>
                <span className="mt-2 line-clamp-2 text-sm font-semibold text-balance md:mt-3 md:text-lg">{t(item.title)}</span>
              </button>
            )
          })}
        </div>
      )}
      <div className="mt-10 flex flex-wrap items-center justify-center gap-5 border-t border-neutral-300 pt-8 text-sm md:mt-16 dark:border-neutral-700">
        <Link href="/bang-gia/video" className="underline underline-offset-4">{t('Bảng Giá Video')}</Link>
        <Link href="/lien-he#ho-tro-nhanh" className="flex items-center gap-3 rounded-full bg-neutral-900 px-5 py-3 text-white dark:bg-white dark:text-black">{t('Đặt Lịch')}<ArrowUpRight size={16} /></Link>
      </div>
      {selection !== null && <Viewer items={items} start={selection} close={() => setSelection(null)} />}
    </div>
  )
}
