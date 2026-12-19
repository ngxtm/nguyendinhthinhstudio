import type { ReactNode } from 'react'
import { publicApiClient } from '@/lib/api/client'
import type { ImageVariants } from '@/lib/responsive-image'
import { SiteImageProvider } from './SitePhoto'

interface Props {
  section: 'about' | 'services' | 'process' | 'pricing' | 'contact'
  children: ReactNode
}

export default async function SiteImages({ section, children }: Props) {
  const images = await publicApiClient<Record<string, ImageVariants>>('/site-images/' + section, {
    next: { revalidate: 3600 },
    signal: AbortSignal.timeout(2000)
  }).catch(() => null)

  return <SiteImageProvider value={images ?? {}}>{children}</SiteImageProvider>
}
