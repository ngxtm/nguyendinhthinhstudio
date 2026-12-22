import { createLocalizedPublicMetadata } from '@/lib/i18n/metadata'

export function generateMetadata() {
  return createLocalizedPublicMetadata({
    title: 'Bảng giá thuê studio tại Nha Trang | NDTStudio',
    description:
      'Xem bảng giá thuê studio tại NDTStudio Nha Trang, gồm giá 2 giờ đầu và chi phí mỗi giờ tiếp theo của từng gói.',
    path: '/bang-gia/thue-studio'
  })
}

export default function StudioRentalLayout({ children }: { children: React.ReactNode }) {
  return children
}
