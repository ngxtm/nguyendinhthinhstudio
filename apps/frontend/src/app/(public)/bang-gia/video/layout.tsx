import { createLocalizedPublicMetadata } from '@/lib/i18n/metadata'

export function generateMetadata() {
  return createLocalizedPublicMetadata({
    title: 'Bảng giá quay video tại Nha Trang | NDTStudio',
    description: 'Tham khảo bảng giá các gói quay và sản xuất video nội dung tại Nha Trang của NDTStudio; liên hệ để tư vấn.',
    path: '/bang-gia/video'
  })
}

export default function VideoPricingLayout({ children }: { children: React.ReactNode }) {
  return children
}
