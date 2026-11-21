import { createLocalizedPublicMetadata } from '@/lib/i18n/metadata'

export function generateMetadata() {
  return createLocalizedPublicMetadata({
    title: 'Chụp ảnh couple tại Nha Trang - Bảng giá | NDTStudio',
    description: 'Tham khảo bảng giá chụp ảnh couple tại Nha Trang cho các cặp đôi và nhu cầu kỷ niệm; liên hệ NDTStudio để tư vấn, đặt lịch.',
    path: '/bang-gia/couple'
  })
}

export default function CouplePricingLayout({ children }: { children: React.ReactNode }) {
  return children
}
