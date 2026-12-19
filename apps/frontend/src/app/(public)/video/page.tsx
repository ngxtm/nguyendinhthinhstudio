import { defaultCatalog, getVideos } from '@/lib/api/videos'
import { getSiteRequest } from '@/lib/i18n/server'
import VideoGallery from './components/VideoGallery'

export const dynamic = 'force-dynamic'

export default async function VideoPage() {
  const { locale } = await getSiteRequest()
  const catalog = await getVideos(locale).catch(() => defaultCatalog)
  return <VideoGallery key={locale} catalog={catalog} failed={catalog === defaultCatalog} />
}
