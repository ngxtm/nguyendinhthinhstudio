/**
 * Public Layout
 * Layout for public-facing pages with Header and Footer
 */

import Footer from '../components/common/Footer'
import Header from '../components/layout/Header'
import IntroLoader from '../components/common/IntroLoader'
import ContactClicks from '../components/common/ContactClicks'
import { ReactNode } from 'react'
import { getPublicCategoryNavigation } from '@/lib/server/public-categories'
import { buildPublicNavigation } from '@/lib/public-navigation'
import { STUDIO_NAME } from '@/config/brand'
import { getPublicLocalization } from '@/lib/i18n/server'

export const revalidate = 60

export default async function PublicLayout({ children }: { children: ReactNode }) {
  const [categories, { t }] = await Promise.all([getPublicCategoryNavigation(), getPublicLocalization()])
  const navigationItems = buildPublicNavigation(categories, t)

  return (
    <>
      <IntroLoader />
      <ContactClicks />
      <Header logoText={STUDIO_NAME} showMobileMenu={true} showSocialLinks={true} navigationItems={navigationItems} />

      {/* Main content with padding for fixed header */}
      <main className="pt-11 md:pt-13">{children}</main>

      {/* Footer - TODO: Create Footer component */}
      <Footer />
    </>
  )
}
