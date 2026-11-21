import { createLocalizedPublicMetadata } from '@/lib/i18n/metadata'
import { getSiteRequest } from '@/lib/i18n/server'
import { loadPricingMessages } from '@/lib/i18n/catalog'
import { LocalizationProvider } from '@/lib/i18n/client'

export function generateMetadata() {
  return createLocalizedPublicMetadata({
    title: 'Bảng giá chụp ảnh, quay video và thuê studio tại Nha Trang | NDTStudio',
    description:
      'Tham khảo bảng giá các gói chụp ảnh cá nhân, cặp đôi, gia đình, team, cưới, quay video và thuê studio tại Nha Trang của NDTStudio.',
    path: '/bang-gia'
  })
}

export default async function PricingLayout({ children }: { children: React.ReactNode }) {
  const { locale } = await getSiteRequest()
  const messages = await loadPricingMessages(locale)
  return <LocalizationProvider locale={locale} messages={messages}>{children}</LocalizationProvider>
}
