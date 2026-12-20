import { useEffect, useRef, useState } from 'react'
import { Images, Play, Star } from 'lucide-react'
import { getTikTokPoster, type Video } from '@/lib/api/videos'
import { previewFrameScript } from '@/lib/preview-frame'

export function TikTokPreview({ id, link }: { id: string; link: string }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const probe = useRef<HTMLIFrameElement>(null)
  const [scale, setScale] = useState(1)
  const [error, setError] = useState(false)
  useEffect(() => {
    const timeout = window.setTimeout(() => setError(true), 15000)
    function handleMessage(event: MessageEvent) {
      if (event.origin === 'null' && event.source === probe.current?.contentWindow && probe.current) {
        const width = event.data?.previewWidth
        // Measure the isolated viewport instead of scaling all high-DPI phones.
        if (Number.isFinite(width) && width >= 100 && width <= 600) {
          setScale(probe.current.clientWidth / width)
        }
        return
      }
      if (event.origin !== 'https://www.tiktok.com' || event.source !== frame.current?.contentWindow) return
      const type = event.data?.type
      if (type === 'onPlayerReady' || type === 'onError' || type === 'onPlayerError') {
        window.clearTimeout(timeout)
        setError(type !== 'onPlayerReady')
      }
    }
    window.addEventListener('message', handleMessage)
    if (probe.current) probe.current.srcdoc = `<script>${previewFrameScript}</script>`
    return () => {
      window.clearTimeout(timeout)
      window.removeEventListener('message', handleMessage)
    }
  }, [])
  return (
    <>
      <div
        className="relative mx-auto aspect-[9/16] w-full overflow-hidden rounded-xl bg-gray-950"
        style={{ maxWidth: scale > 1 ? `${100 / scale}vw` : undefined }}
      >
        <iframe
          ref={probe}
          sandbox="allow-scripts"
          tabIndex={-1}
          aria-hidden="true"
          title="Đo kích thước khung"
          className="pointer-events-none absolute top-0 left-0 h-1 w-[600px] max-w-none! border-0 opacity-0"
        />
        <iframe
          ref={frame}
          src={`https://www.tiktok.com/player/v1/${id}?autoplay=0&rel=0`}
          title="Xem trước TikTok"
          allowFullScreen
          onError={() => setError(true)}
          style={{ width: `${100 * scale}%`, height: `${100 * scale}%` }}
          className="absolute top-0 left-0 max-w-none! border-0"
        />
      </div>
      {error && (
        <p role="status" className="text-xs text-amber-800">
          TikTok chưa phát được nội dung này. Thử mở liên kết bên dưới.
        </p>
      )}
      <a className="block text-center text-blue-700" href={link} target="_blank" rel="noreferrer">
        Mở trên TikTok ↗
      </a>
    </>
  )
}

type Props = {
  video: Video
  src?: string
  manual: boolean
  localClip?: string
  lookup?: string
}

export function CoverPreview({ video, src, manual, localClip, lookup }: Props) {
  const [result, setResult] = useState<{ posterUrl?: string }>()
  const [broken, setBroken] = useState(false)
  useEffect(() => {
    if (!lookup || src) return
    const controller = new AbortController()
    getTikTokPoster(lookup, controller.signal)
      .then(data => {
        if (!controller.signal.aborted) setResult(data)
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({})
      })
    return () => controller.abort()
  }, [lookup, src])

  const url = src || result?.posterUrl
  const Icon = !localClip && video.tiktokUrl?.includes('/photo/') ? Images : Play
  return (
    <div className="flex items-center gap-3">
      <div className="relative aspect-[9/16] w-24 shrink-0 overflow-hidden rounded-lg bg-gray-800 text-white">
        {!broken && url ? (
          <img
            src={url}
            alt="Xem trước ảnh bìa"
            className="absolute inset-0 size-full object-cover"
            onError={() => setBroken(true)}
          />
        ) : !broken && localClip ? (
          <video
            muted
            playsInline
            preload="auto"
            src={localClip}
            className="absolute inset-0 size-full object-cover"
            onLoadedMetadata={e => {
              e.currentTarget.currentTime = Math.min(1, e.currentTarget.duration / 2)
            }}
            onError={() => setBroken(true)}
          />
        ) : null}
        <span className="absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent" />
        {video.featured && <Star className="absolute top-2 right-2 size-3 fill-white" />}
        <span className="absolute top-1/2 left-1/2 grid size-8 -translate-1/2 place-items-center rounded-full border border-white/60 bg-black/20">
          <Icon className="size-4" />
        </span>
        <span className="absolute inset-x-2 bottom-2 truncate text-[10px]">{video.category}</span>
      </div>
      <div>
        <p>Ảnh bìa trên trang Video</p>
        <p role="status" className="mt-1 text-xs font-normal text-gray-600">
          {broken
            ? 'Không tải được ảnh bìa. Hãy chọn ảnh khác.'
            : manual
              ? 'Ảnh tự chọn'
              : localClip
                ? 'Khung hình tạm. Khi lưu, hệ thống tự chọn khung hình từ video.'
                : url
                  ? 'Ảnh tự động'
                  : lookup && !result
                    ? 'Đang lấy ảnh bìa…'
                    : lookup
                      ? 'Không lấy được ảnh TikTok. Bạn có thể tải ảnh riêng.'
                      : 'Chưa có ảnh bìa.'}
        </p>
      </div>
    </div>
  )
}
