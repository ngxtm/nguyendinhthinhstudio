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
  style?: CSSProperties
}

export default function HomePhoto({ image, alt, sizes, priority = false, style }: Props) {
  const [failed, setFailed] = useState(false)
  const remote = !failed && image.variants
  const source = remote ? getResponsiveImageProps(remote, sizes, true) : { src: image.fallback }

  // imgproxy already supplies the resized WebPs. Keep the local copy for rolling deployments.
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      {...source}
      alt={alt}
      className="absolute inset-0 h-full w-full object-cover"
      style={style}
      loading={priority ? 'eager' : 'lazy'}
      fetchPriority={priority ? 'high' : 'auto'}
      decoding="async"
      onError={remote ? () => setFailed(true) : undefined}
    />
  )
}
