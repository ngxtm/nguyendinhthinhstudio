'use client'

import { useState } from 'react'
import type { CSSProperties } from 'react'
import type { HomeImage } from '@/config/images'
import { getResponsiveImageProps } from '@/lib/responsive-image'

interface Props {
  image: HomeImage
  alt: string
  sizes: string
  priority?: boolean
  className?: string
  style?: CSSProperties
}

export default function HomePhoto({ image, alt, sizes, priority = false, className = '', style }: Props) {
  const [failed, setFailed] = useState(false)
  const remote = !failed && image.variants
  const source = remote ? getResponsiveImageProps(remote, sizes, true) : { src: image.fallback }

  // Override the mobile img height reset so object-cover fills the entire frame.
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      {...source}
      alt={alt}
      ref={element => {
        // An SSR image can finish with an error before React attaches onError.
        if (remote && element?.complete && element.naturalWidth === 0) setFailed(true)
      }}
      className={`absolute inset-0 !h-full w-full object-cover ${className}`}
      style={style}
      loading={priority ? 'eager' : 'lazy'}
      fetchPriority={priority ? 'high' : 'auto'}
      decoding="async"
      onError={remote ? () => setFailed(true) : undefined}
    />
  )
}
