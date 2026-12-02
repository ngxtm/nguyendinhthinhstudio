import { getPublishedPricing } from '@/lib/api/pricing'
import PriceClient from './PriceClient'

export default async function TeamPricePage() {
  const { prices, hiddenPackageIds, content } = await getPublishedPricing('team')
  return <PriceClient prices={prices} hiddenPackageIds={hiddenPackageIds} content={content} />
}
