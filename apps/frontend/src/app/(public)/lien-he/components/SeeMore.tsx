import { getPublicLocalization } from '@/lib/i18n/server'
import SeeMoreDetail from './SeeMoreDetail'
import SeeMoreDetail1Img from '../images/seemore1.jpg'
import SeeMoreDetail2Img from '../images/seemore2.jpg'
import SeeMoreDetail3Img from '../images/seemore3.jpg'

interface SeeMoreProps {
  className?: string
}

export default async function SeeMore({ className }: Readonly<SeeMoreProps>) {
  const { t } = await getPublicLocalization()
  return (
    <div className={`grid grid-cols-1 gap-6 md:grid-cols-3 ${className}`}>
      <SeeMoreDetail
        imgSrc={SeeMoreDetail1Img}
        title={t('THƯ VIỆN')}
        description={t('Thư viện ảnh tổng hợp hơn 1000 bộ hình, video')}
        titleButton={t('Xem Thêm')}
        linkUrl='/thu-vien'
      />
      <SeeMoreDetail
        imgSrc={SeeMoreDetail2Img}
        title={t('BẢNG GIÁ')}
        description={t('Xem bảng giá tại Studio')}
        titleButton={t('Xem Thêm')}
        linkUrl='/bang-gia'
      />
      <SeeMoreDetail
        imgSrc={SeeMoreDetail3Img}
        title={t('DỊCH VỤ')}
        description={t('Tìm hiểu về dịch vụ')}
        titleButton={t('Xem Thêm')}
        linkUrl='/gioi-thieu/dich-vu'
      />
    </div>
  )
}
