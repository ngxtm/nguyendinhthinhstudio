import { createLocalizedPublicMetadata } from '@/lib/i18n/metadata'

export function generateMetadata() {
  return createLocalizedPublicMetadata({
    title: 'Bảng giá thuê studio tại Nha Trang | NDTStudio',
    description:
      'Thuê studio tại Nha Trang với phông vô cực hoặc phông giấy. Xem giá 2 giờ đầu, giá mỗi giờ tiếp theo và các tiện ích đi kèm tại NDTStudio.',
    path: '/bang-gia/thue-studio'
  })
}

export default function StudioRentalLayout({ children }: { children: React.ReactNode }) {
  return children
}
