'use client'

import { useEffect } from 'react'
import { recordContactClick } from '@/lib/api/stats'
import { albumSlugFromPath, contactChannel } from '@/lib/contact-clicks'

/**
 * Counts clicks on contact links anywhere on the public site, so links added later are counted too.
 * It only listens: opening Zalo or calling must never wait for or depend on the count.
 */
export default function ContactClicks() {
  useEffect(() => {
    function record(event: MouseEvent) {
      // auxclick also fires for the right button, which only opens a menu.
      if (event.type === 'auxclick' && event.button !== 1) return
      const link = event.target instanceof Element ? event.target.closest('a') : null
      const channel = link && contactChannel(link.href)
      if (channel) recordContactClick(channel, albumSlugFromPath(window.location.pathname)).catch(() => {})
    }

    document.addEventListener('click', record)
    document.addEventListener('auxclick', record)
    return () => {
      document.removeEventListener('click', record)
      document.removeEventListener('auxclick', record)
    }
  }, [])

  return null
}
