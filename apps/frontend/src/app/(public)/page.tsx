import DividerWithText from '../components/common/DividerWithText'
import AppHero from '../components/layout/Hero'
import TwoLayoutSection from '../components/layout/TwoLayout'

import ServiceOverview from '../components/layout/ServiceOverview'
import AnimatedContent from '../components/common/AnimatedContent'
import SocialSection from '../components/common/SocialSection'
import OneLayoutSection from '../components/layout/OneLayout'
import LatestCollections from '../components/layout/LatestCollections'
import { getHomepageCollection } from '@/lib/api/homepage-collection'
import { getHomeImages } from '@/config/images'
import { createLocalizedPublicMetadata } from '@/lib/i18n/metadata'
import { categoryHref } from '@/lib/public-navigation'
import { getPublicCategorySlugs } from '@/lib/server/public-categories'
import { getPublicLocalization } from '@/lib/i18n/server'

export const revalidate = 60

export function generateMetadata() {
  return createLocalizedPublicMetadata({
    title: 'Studio chụp ảnh tại Nha Trang | NDTStudio',
    description:
      'Chụp ảnh cưới, gia đình, beauty và couple, kỷ yếu tại Nha Trang. Xem thư viện, bảng giá và liên hệ đặt lịch cùng NDTStudio.',
    path: '/'
  })
}

export default async function Home() {
  const { locale, t } = await getPublicLocalization()
  const [publicCategorySlugs, { heroImages, collectionImages }, latestAlbums] = await Promise.all([
    getPublicCategorySlugs(),
    getHomeImages(),
    getHomepageCollection(locale).catch(error => {
      console.error('Failed to load latest collections:', error)
      return { albums: [] }
    })
  ])

  return (
    <div className="space-y-6 sm:space-y-8 md:space-y-10 lg:space-y-12">
      <AppHero images={heroImages} />
      <LatestCollections albums={latestAlbums.albums} />
      <div className="mt-6 sm:mt-8 md:mt-10">
        <OneLayoutSection
          imgSrc={collectionImages[0]}
          title={t('CHỤP ẢNH TẠI NHA TRANG')}
          titleButton={t('KHÁM PHÁ NGAY')}
          buttonLink="/thu-vien"
        />
      </div>
      <AnimatedContent direction="horizontal" reverse={true} distance={800} duration={1.5} threshold={0.1}>
        <DividerWithText
          text={t('HOT & TRENDING')}
          textClassName="text-[#cccccc] text-sm"
          className="mt-6 px-6 sm:mt-8 md:mt-10 md:px-16"
        />
      </AnimatedContent>
      <div className="space-y-6 sm:space-y-8 md:space-y-5">
        <TwoLayoutSection
          pic1src={collectionImages[1]}
          pic1title={t('KHÁM PHÁ BỘ ẢNH')}
          pic1titleButton={t('DỄ THƯƠNG')}
          pic1ButtonLink={categoryHref('beauty', publicCategorySlugs)}
          pic2src={collectionImages[3]}
          pic2title={t('KHÁM PHÁ BỘ ẢNH')}
          pic2titleButton={t('CÁ TÍNH')}
          pic2ButtonLink={categoryHref('quyen-ru', publicCategorySlugs)}
          pic1width={550}
          pic1height={700}
          pic2width={550}
          pic2height={700}
          containerGap={16}
          mobileStackVertical={true}
        />
        <TwoLayoutSection
          pic1src={collectionImages[2]}
          pic1title={t('KHÁM PHÁ BỘ ẢNH')}
          pic1titleButton={t('WEDDING')}
          pic1ButtonLink={categoryHref('wedding', publicCategorySlugs)}
          pic2src={collectionImages[4]}
          pic2title={t('KHÁM PHÁ BỘ ẢNH')}
          pic2titleButton={t('NÀNG THƠ')}
          pic2ButtonLink={categoryHref('cong-chua', publicCategorySlugs)}
          pic1width={550}
          pic1height={800}
          pic2width={550}
          pic2height={800}
          containerGap={16}
          mobileStackVertical={true}
        />
      </div>
      <AnimatedContent direction="horizontal" distance={500} reverse={true} duration={1.5}>
        <DividerWithText
          text={t('FEATURED')}
          textClassName="text-[#cccccc] text-sm"
          className="mt-6 px-6 sm:mt-8 md:mt-10 md:px-16"
        />
      </AnimatedContent>
      <AnimatedContent distance={200} direction="vertical" duration={1.5}>
        <OneLayoutSection
          imgSrc={collectionImages[5]}
          title={t('READY TO SHOOT')}
          titleButton={t('BOOKING NOW')}
          buttonLink="/lien-he#ho-tro-nhanh"
        />
      </AnimatedContent>
      <div className="space-y-6 sm:space-y-8">
        <ServiceOverview
          title1ButtonLink="/thu-vien"
          title2ButtonLink="/lien-he#ho-tro-nhanh"
          title3ButtonLink="/gioi-thieu"
        />
        <SocialSection />
      </div>
    </div>
  )
}
