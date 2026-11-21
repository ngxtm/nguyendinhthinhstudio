import { createPublicMetadata } from '@/lib/seo'
import { getPublicLocalization } from './server'

export async function createLocalizedPublicMetadata(copy: Parameters<typeof createPublicMetadata>[0]) {
  const { locale, t } = await getPublicLocalization()
  return createPublicMetadata({ ...copy, title: t(copy.title), description: t(copy.description), locale })
}
