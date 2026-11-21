import { createLocalizedPublicMetadata } from '@/lib/i18n/metadata'

export function generateMetadata() {
  return createLocalizedPublicMetadata({
    title: 'Chụp ảnh cá nhân tại Nha Trang - Bảng giá | NDTStudio',
    description: 'Tham khảo bảng giá chụp ảnh cá nhân tại Nha Trang cho nữ, nam, mẹ bầu và trẻ em; liên hệ NDTStudio để tư vấn, đặt lịch.',
    path: '/bang-gia/ca-nhan'
  })
}

export default function IndividualPricingLayout({ children }: { children: React.ReactNode }) {
  return children
}
