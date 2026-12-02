'use client'

import { useEffect, useState } from 'react'
import { STUDIO_NAME } from '@/config/brand'
import styles from './IntroLoader.module.css'

const STORAGE_KEY = 'ndt-intro-seen'
// Khớp với timeline trong IntroLoader.module.css (overlay-out: delay 2.2s + 0.6s).
const INTRO_DURATION_MS = 2800

/*
 * Chạy trước khi trình duyệt paint lớp phủ: nếu phiên này đã xem intro thì ẩn ngay,
 * tránh nháy màn đen khi reload hoặc mở trang khác bằng full page load.
 * Route public không có CSP (proxy.ts chỉ áp cho /admin) nên script inline được phép.
 */
const SKIP_IF_SEEN_SCRIPT = `try{if(sessionStorage.getItem('${STORAGE_KEY}'))document.documentElement.dataset.intro='seen'}catch(e){}`

export default function IntroLoader() {
  const [visible, setVisible] = useState(true)

  useEffect(() => {
    let seen = false
    try {
      seen = sessionStorage.getItem(STORAGE_KEY) !== null
      sessionStorage.setItem(STORAGE_KEY, '1')
    } catch {
      // sessionStorage có thể bị chặn (private mode); CSS vẫn tự ẩn lớp phủ.
    }

    if (seen) {
      setVisible(false)
      return
    }

    const timer = window.setTimeout(() => setVisible(false), INTRO_DURATION_MS)
    return () => window.clearTimeout(timer)
  }, [])

  if (!visible) return null

  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: SKIP_IF_SEEN_SCRIPT }} />
      <div className={styles.overlay} aria-hidden="true">
        <svg className={styles.logo} viewBox="0 0 400 90" role="presentation">
          <text className={styles.text} x="50%" y="50%" textAnchor="middle" dominantBaseline="central">
            {STUDIO_NAME}
          </text>
        </svg>
      </div>
    </>
  )
}
