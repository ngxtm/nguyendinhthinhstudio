'use client'

import { useState } from 'react'
import { MousePointerClick } from 'lucide-react'
import { getContactStats, type ContactStats, type ContactStatsDays } from '@/lib/api/stats'
import { formatFullCount } from '@/lib/format'
import { useAbortableEffect } from '../hooks'

const RANGES: ContactStatsDays[] = [7, 30, 90]
const CHANNELS = [
  ['zalo', 'Zalo'],
  ['phone', 'Gọi điện'],
  ['facebook', 'Facebook'],
  ['tiktok', 'TikTok']
] as const

export default function ContactStatsPanel() {
  const [days, setDays] = useState<ContactStatsDays>(30)
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<{ request: string; stats?: ContactStats }>()
  const request = `${days}:${attempt}`
  // Until the answer for the current choice arrives, older numbers are not shown.
  const current = result?.request === request ? result : undefined

  useAbortableEffect(
    async signal => {
      try {
        const stats = await getContactStats(days, signal)
        if (!signal.aborted) setResult({ request, stats })
      } catch (error) {
        if (signal.aborted) return
        console.error('Failed to load contact statistics:', error)
        setResult({ request })
      }
    },
    [request]
  )

  return (
    <section aria-labelledby="contact-stats-title" className="mb-8 rounded-lg bg-white p-4 shadow sm:p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 id="contact-stats-title" className="flex items-center gap-2 text-xl font-semibold">
          <MousePointerClick className="h-5 w-5" aria-hidden />
          Khách bấm liên hệ
        </h2>
        <div role="group" aria-label="Khoảng thời gian" className="flex gap-2">
          {RANGES.map(range => (
            <button
              key={range}
              type="button"
              aria-pressed={days === range}
              onClick={() => setDays(range)}
              className={`rounded-lg border-2 px-3 py-1.5 text-sm font-medium transition-colors ${
                days === range ? 'border-blue-600 bg-blue-50 text-blue-600' : 'border-gray-200 hover:border-blue-400'
              }`}
            >
              {range} ngày
            </button>
          ))}
        </div>
      </div>

      {!current ? (
        <p role="status" className="py-8 text-center text-gray-500">
          Đang tải số lượt bấm...
        </p>
      ) : !current.stats ? (
        <div role="alert" className="py-8 text-center">
          <p className="mb-3 text-red-600">Không tải được số lượt bấm.</p>
          <button
            type="button"
            onClick={() => setAttempt(value => value + 1)}
            className="rounded-lg border-2 border-gray-200 px-4 py-2 text-sm font-medium hover:border-blue-400 hover:bg-blue-50"
          >
            Thử lại
          </button>
        </div>
      ) : current.stats.since === null ? (
        <p className="py-8 text-center text-gray-500">Chưa có dữ liệu. Số sẽ hiện khi có lượt xem hoặc lượt bấm.</p>
      ) : (
        <Numbers stats={current.stats} since={current.stats.since} />
      )}
    </section>
  )
}

function Numbers({ stats, since }: { stats: ContactStats; since: string }) {
  const total = CHANNELS.reduce((sum, [channel]) => sum + stats.channels[channel], 0)

  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <Figure label="Tổng" value={total} className="col-span-2 bg-blue-50 text-blue-600 sm:col-span-1" />
        {CHANNELS.map(([channel, label]) => (
          <Figure key={channel} label={label} value={stats.channels[channel]} className="text-gray-900" />
        ))}
      </div>

      {/* Split the text, so the date is not shifted by the browser's time zone. */}
      <p className="mt-3 text-sm text-gray-500">
        Số ước lượng, bắt đầu đếm từ ngày {since.split('-').reverse().join('/')}. Đây là số lượt bấm, không phải số khách.
      </p>

      {stats.albums.length === 0 ? (
        <p className="py-6 text-center text-gray-500">Chưa có bộ ảnh nào được bấm liên hệ trong khoảng này.</p>
      ) : (
        <table className="mt-4 w-full table-fixed text-sm">
          <caption className="sr-only">Bộ ảnh có nhiều lượt bấm liên hệ</caption>
          <thead>
            <tr className="border-b border-gray-200 text-gray-600">
              <th scope="col" className="py-2 pr-2 text-left font-medium">
                Bộ ảnh
              </th>
              <th scope="col" className="w-20 py-2 text-right font-medium sm:w-32">
                Lượt xem
              </th>
              <th scope="col" className="w-20 py-2 text-right font-medium sm:w-32">
                Lượt bấm
              </th>
            </tr>
          </thead>
          <tbody>
            {stats.albums.map(album => (
              <tr key={album.id} className="border-b border-gray-100 last:border-0">
                <td className="py-2 pr-2 wrap-anywhere">
                  <a href={`/admin/albums/${album.slug}`} className="font-medium text-blue-600 hover:underline">
                    {album.title}
                  </a>
                </td>
                <td className="py-2 text-right tabular-nums">{formatFullCount(album.views)}</td>
                <td className="py-2 text-right font-semibold tabular-nums">{formatFullCount(album.clicks)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  )
}

function Figure({ label, value, className }: { label: string; value: number; className: string }) {
  return (
    <div role="group" aria-label={label} className={`rounded-lg border border-gray-100 p-3 ${className}`}>
      <p className="text-sm font-medium text-gray-600">{label}</p>
      <p className="text-2xl font-bold tabular-nums">{formatFullCount(value)}</p>
    </div>
  )
}
