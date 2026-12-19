import SiteImages from '@/app/components/layout/SiteImages'
import { getPublicLocalization } from '@/lib/i18n/server'
import ServiceComponent from './components/ServiceComponent'
import StylistComponent from './components/StylistComponent'
import MakeupComponent from './components/MakeupComponent'
import ImageProductionComponent from './components/ImageProductionComponent'
import CreativeDirectorComponent from './components/CreativeDirectorComponent'
import ServiceProcessComponnent from './components/ServiceProcessComponnent'
import DividerWithText from '@/app/components/common/DividerWithText'
import SeeMore from '@/app/(public)/lien-he/components/SeeMore'
import AnimatedContent from '@/app/components/common/AnimatedContent'
import { createLocalizedPublicMetadata } from '@/lib/i18n/metadata'

export function generateMetadata() {
  return createLocalizedPublicMetadata({
    title: 'Dịch vụ sản xuất hình ảnh | NDTStudio',
    description: 'Khám phá dịch vụ stylist, makeup, chụp ảnh, quay phim và chỉ đạo sáng tạo tại NDTStudio.',
    path: '/gioi-thieu/dich-vu'
  })
}

export default async function Service() {
  const { t } = await getPublicLocalization()
  return (
    <SiteImages section="services">
      <div className="pt-10 sm:pt-14">
        <ServiceComponent />
        <StylistComponent />
        <MakeupComponent />
        <ImageProductionComponent />
        <CreativeDirectorComponent />
        <AnimatedContent direction="horizontal" duration={1.5} distance={250} threshold={0.1} className="h-fit sm:h-full">
          <DividerWithText
            text={t('QUY TRÌNH DỊCH VỤ')}
            textClassName="text-[#888888] dark:text-neutral-400 text-sm md:text-base"
            className="px-4 sm:px-6 md:px-8 lg:px-12"
          />
        </AnimatedContent>

        <ServiceProcessComponnent />
        <AnimatedContent
          direction="horizontal"
          reverse={true}
          duration={1.5}
          distance={250}
          threshold={0.1}
          className="h-fit sm:h-full"
        >
          <DividerWithText
            text="XEM THÊM"
            textClassName="text-[#888888] dark:text-neutral-400 text-sm md:text-base"
            className="mb-10 px-4 sm:px-6 md:px-8 lg:px-12"
          />
        </AnimatedContent>
        <SeeMore className="mb-4 px-4 sm:px-6 md:px-8 lg:px-12" />
      </div>
    </SiteImages>
  )
}
