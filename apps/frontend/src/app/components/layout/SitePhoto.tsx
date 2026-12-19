'use client'

import { createContext, useContext, type ReactNode } from 'react'
import type { ImageVariants } from '@/lib/responsive-image'
import HomePhoto from './HomePhoto'

const SiteImages = createContext<Record<string, ImageVariants>>({})
export function SiteImageProvider({ value, children }: { value: Record<string, ImageVariants>; children: ReactNode }) {
  return <SiteImages.Provider value={value}>{children}</SiteImages.Provider>
}

interface Props {
  src: string
  alt: string
  sizes?: string
  priority?: boolean
  className?: string
}

export default function SitePhoto({ src, sizes = '(min-width: 768px) 50vw, 100vw', ...props }: Props) {
  const variants = useContext(SiteImages)[src]
  return <HomePhoto key={src} image={{ variants, fallback: '/images/site-fallback/' + src }} sizes={sizes} {...props} />
}
