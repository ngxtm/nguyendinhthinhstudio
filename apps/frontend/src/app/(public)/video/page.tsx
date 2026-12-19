import { publicApiClient } from '@/lib/api/client'
import { defaultCatalog, getVideos } from '@/lib/api/videos'
import { getSiteRequest } from '@/lib/i18n/server'
import type { ImageVariants } from '@/lib/responsive-image'
import type { HomeImage } from '@/config/images'
import VideoGallery from './components/VideoGallery'

export const dynamic = 'force-dynamic'

// Studio illustrations for the original TikTok posts until an editor supplies a poster.
const illustrations: Record<string, string> = {
  '7531227572168920338': 'process/p2.webp',
  '7536610904654368008': 'process/qt-11.webp',
  '7484559239889816840': 'pricing/wedding.webp',
  '7535426507011902738': 'process/qt-9.webp',
  '7522692690752867602': 'process/qt-10.webp'
}

export default async function VideoPage() {
  const { locale } = await getSiteRequest()
  const catalog = await getVideos(locale).catch(() => defaultCatalog)
  const covers: Record<string, HomeImage> = {}
  const missing = catalog.videos.filter(video => !video.posterUrl && illustrations[video.id])
  const sections = new Set(missing.map(video => illustrations[video.id].split('/')[0]))
  await Promise.all([...sections].map(async section => {
    const variants = await publicApiClient<Record<string, ImageVariants>>('/site-images/' + section, {
      next: { revalidate: 3600 },
      signal: AbortSignal.timeout(2000)
    }).catch(() => null)
    for (const video of missing) {
      const name = illustrations[video.id]
      if (name.startsWith(section + '/')) {
        covers[video.id] = { variants: variants?.[name], fallback: '/images/site-fallback/' + name }
      }
    }
  }))

  return <VideoGallery key={locale} catalog={catalog} covers={covers} failed={catalog === defaultCatalog} />
}
