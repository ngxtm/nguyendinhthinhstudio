import { createLocalizedPublicMetadata } from '@/lib/i18n/metadata'

export function generateMetadata() {
  return createLocalizedPublicMetadata({
    title: 'Bộ sưu tập video | NDTStudio',
    description: 'Khám phá các bộ sưu tập video và nội dung sáng tạo do NDTStudio thực hiện.',
    path: '/video'
  })
}

export default function VideoLayout({ children }: { children: React.ReactNode }) {
  return children
}
