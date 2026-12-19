import SiteImages from '@/app/components/layout/SiteImages'
import { getPublicCategorySlugs } from '@/lib/server/public-categories'
import PricingClient from './PricingClient'

export default async function Pricing() {
  const publicCategorySlugs = await getPublicCategorySlugs()

  return <SiteImages section="pricing"><PricingClient publicCategorySlugs={[...publicCategorySlugs]} /></SiteImages>
}
