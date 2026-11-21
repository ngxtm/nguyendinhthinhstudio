import { createLocalizedPublicMetadata } from '@/lib/i18n/metadata'

export function generateMetadata() {
  return createLocalizedPublicMetadata({
    title: 'Chụp ảnh team tại Nha Trang - Bảng giá | NDTStudio',
    description:
      'Tham khảo bảng giá chụp ảnh team tại Nha Trang, profile cá nhân, ảnh nhóm và hình ảnh branding; liên hệ NDTStudio để tư vấn.',
    path: '/bang-gia/team'
  })
}

export default function TeamPricingLayout({ children }: { children: React.ReactNode }) {
  return children
}
