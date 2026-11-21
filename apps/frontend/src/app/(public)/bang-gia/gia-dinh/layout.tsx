import { createLocalizedPublicMetadata } from '@/lib/i18n/metadata'

export function generateMetadata() {
  return createLocalizedPublicMetadata({
    title: 'Chụp ảnh gia đình tại Nha Trang - Bảng giá | NDTStudio',
    description: 'Tham khảo bảng giá chụp ảnh gia đình tại Nha Trang và các gói hiện có của NDTStudio; liên hệ để được tư vấn.',
    path: '/bang-gia/gia-dinh'
  })
}

export default function FamilyPricingLayout({ children }: { children: React.ReactNode }) {
  return children
}
