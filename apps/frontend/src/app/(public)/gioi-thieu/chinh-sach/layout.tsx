import SiteImages from '@/app/components/layout/SiteImages'
import { createLocalizedPublicMetadata } from '@/lib/i18n/metadata'

export function generateMetadata() {
  return createLocalizedPublicMetadata({
    title: 'Chính sách bảo hành và dịch vụ | NDTStudio',
    description: 'Thông tin về chính sách bảo hành hình ảnh, dịch vụ và quyền lợi khách hàng tại NDTStudio.',
    path: '/gioi-thieu/chinh-sach'
  })
}

export default function PolicyLayout({ children }: { children: React.ReactNode }) {
  return <SiteImages section="about">{children}</SiteImages>
}
