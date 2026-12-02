'use client'

import { useEffect, useState } from 'react'
import { STUDIO_NAME } from '@/config/brand'
import styles from './IntroLoader.module.css'

// Khớp với timeline trong IntroLoader.module.css (overlay-out: delay 2.2s + 0.6s).
const INTRO_DURATION_MS = 2800

/*
 * Màn chờ hiện ở mỗi lần tải trang (kể cả reload). Điều hướng phía client giữa các trang
 * public không hiện lại vì layout (public) không bị mount lại.
 */
export default function IntroLoader() {
  const [visible, setVisible] = useState(true)

  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(false), INTRO_DURATION_MS)
    return () => window.clearTimeout(timer)
  }, [])

  if (!visible) return null

  return (
    <div className={styles.overlay} aria-hidden="true">
      <svg className={styles.logo} viewBox="0 0 400 90" role="presentation">
        <text className={styles.text} x="50%" y="50%" textAnchor="middle" dominantBaseline="central">
          {STUDIO_NAME}
        </text>
      </svg>
    </div>
  )
}
