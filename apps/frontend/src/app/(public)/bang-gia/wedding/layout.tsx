import { createLocalizedPublicMetadata } from '@/lib/i18n/metadata'

export function generateMetadata() {
  return createLocalizedPublicMetadata({
    title: 'Chụp ảnh cưới tại Nha Trang - Bảng giá | NDTStudio',
    description: 'Tham khảo bảng giá các gói chụp ảnh cưới tại Nha Trang của NDTStudio; liên hệ để được tư vấn theo nhu cầu.',
    path: '/bang-gia/wedding'
  })
}

export default function WeddingPricingLayout({ children }: { children: React.ReactNode }) {
  return children
}
