import { publicApiClient } from '@/lib/api/client'
import type { ImageVariants } from '@/lib/responsive-image'

export interface HomeImage {
  fallback: string
  variants?: ImageVariants
}

export async function getHomeImages() {
  const images = await publicApiClient<Record<string, ImageVariants>>('/home-images', {
    next: { revalidate: 60 },
    signal: AbortSignal.timeout(1500)
  }).catch(() => null)

  function group(name: string, count: number): HomeImage[] {
    return Array.from({ length: count }, (_, index) => {
      const filename = name + '-' + String(index + 1).padStart(2, '0') + '.webp'
      return { fallback: '/images/home-fallback/' + filename, variants: images?.[filename] }
    })
  }

  return { heroImages: group('hero', 4), collectionImages: group('collection', 6) }
}
