'use client'
import { useLocalization } from '@/lib/i18n/client'
import Script from 'next/script'
import Link from 'next/link'
import { businessProfile } from '@/config/business'
import { absoluteUrl, SITE_URL, serializeStructuredData } from '@/lib/seo'
import DividerWithText from '../../components/common/DividerWithText'
import NavigationLinks from '../../components/common/NavigationLinks'
import ServiceCategories from './components/ServiceCategories'
import { useState } from 'react'
import TablePricePerCategory from './components/TablePricePerCategory'
import { serviceCategories, premiumCategories, standardCategories } from './data/bang-gia'

interface PricingClientProps {
  publicCategorySlugs: string[]
}

export default function PricingClient({ publicCategorySlugs }: Readonly<PricingClientProps>) {
  const { locale, t } = useLocalization()
  const [openAccordions, setOpenAccordions] = useState<Set<string>>(new Set())

  const toggleAccordion = (id: string) => {
    setOpenAccordions(prev => {
      const newSet = new Set(prev)
      if (newSet.has(id)) {
        newSet.delete(id)
      } else {
        newSet.add(id)
      }
      return newSet
    })
  }

  // JSON-LD for Service Offerings
  const servicesSchema = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    inLanguage: locale,
    itemListElement: [
      {
        '@type': 'Service',
        '@id': absoluteUrl('/bang-gia#premium'),
        name: 'Premium Photography Package - NDTStudio',
        description:
          t('Gói dịch vụ hình ảnh cao cấp với phương châm "Like a Stars". Sử dụng thiết bị và công nghệ cao cấp nhất trong ngành nhiếp ảnh.'),
        provider: { '@id': businessProfile.id },
        serviceType: 'Photography',
        areaServed: {
          '@type': 'Country',
          name: 'Vietnam'
        },
        offers: {
          '@type': 'AggregateOffer',
          priceCurrency: 'VND',
          lowPrice: '3000000',
          highPrice: '20000000',
          offerCount: '10'
        }
      },
      {
        '@type': 'Service',
        '@id': absoluteUrl('/bang-gia#standard'),
        name: 'Standard Photography Package - NDTStudio',
        description:
          t('Gói dịch vụ hình ảnh tiết kiệm với tinh thần "Make it easy", "Do it faster". Phù hợp với khách hàng trẻ trung, năng động.'),
        provider: { '@id': businessProfile.id },
        serviceType: 'Photography',
        areaServed: {
          '@type': 'Country',
          name: 'Vietnam'
        },
        offers: {
          '@type': 'AggregateOffer',
          priceCurrency: 'VND',
          lowPrice: '2000000',
          highPrice: '15000000',
          offerCount: '10'
        }
      },
      {
        '@type': 'Service',
        '@id': absoluteUrl('/bang-gia#wedding'),
        name: 'Wedding Photography - NDTStudio',
        description: t('Dịch vụ chụp ảnh cưới chuyên nghiệp với phong cách nghệ thuật độc đáo'),
        provider: { '@id': businessProfile.id },
        serviceType: 'Wedding Photography',
        areaServed: {
          '@type': 'Country',
          name: 'Vietnam'
        }
      },
      {
        '@type': 'Service',
        '@id': absoluteUrl('/bang-gia#couple'),
        name: 'Couple Photography - NDTStudio',
        description: t('Dịch vụ chụp ảnh cặp đôi, đôi bạn thân, nhóm bạn với nhiều concept độc đáo'),
        provider: { '@id': businessProfile.id },
        serviceType: 'Couple Photography',
        areaServed: {
          '@type': 'Country',
          name: 'Vietnam'
        }
      }
    ]
  }

  // Breadcrumb Schema
  const breadcrumbSchema = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      {
        '@type': 'ListItem',
        position: 1,
        name: t('Trang chủ'),
        item: SITE_URL
      },
      {
        '@type': 'ListItem',
        position: 2,
        name: t('Bảng giá'),
        item: absoluteUrl('/bang-gia')
      }
    ]
  }

  return (
    <>
      <div className="px-6 md:px-16">
        <div className="space-y-6 sm:space-y-4">
          <h1 className="mt-8 text-center text-xl font-bold md:text-4xl">{t('BẢNG GIÁ DỊCH VỤ TẠI NHA TRANG')}</h1>

          {/* Navigation Links */}
          <div className="mt-6 mb-4 flex justify-center">
            <NavigationLinks
              links={[
                { label: t('Cá Nhân'), href: '/bang-gia/ca-nhan' },
                { label: t('Couple'), href: '/bang-gia/couple' },
                { label: t('Wedding'), href: '/bang-gia/wedding' },
                { label: t('Video'), href: '/bang-gia/video' },
                { label: t('Thuê Studio'), href: '/bang-gia/thue-studio' }
              ]}
              linkClassName="text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-neutral-100 font-medium transition-colors"
              separatorClassName="text-neutral-300"
            />
          </div>
          <div className="flex justify-center gap-4 text-sm text-neutral-600 dark:text-neutral-300">
            <a
              href="/thu-vien"
              className="underline-offset-4 transition-colors hover:text-neutral-900 hover:underline dark:hover:text-neutral-100"
            >
              {t('Xem thư viện')}
            </a>
            <a
              href="/lien-he#ho-tro-nhanh"
              className="underline-offset-4 transition-colors hover:text-neutral-900 hover:underline dark:hover:text-neutral-100"
            >
              {t('Liên hệ đặt lịch')}
            </a>
          </div>

          <DividerWithText
            text="NDTStudio"
            textClassName="text-[#888888] dark:text-neutral-400 text-sm"
          />

          {/* Art - Beauty - Fashion */}
          <div className="mx-auto mt-16 max-w-4xl">
            <div className="text-center">
              <h2 className="mb-4 text-3xl font-bold text-[#585858] dark:text-neutral-300">{t('Art - Beauty - Fashion')}</h2>
              <div className="my-4 h-px w-14 border border-b-2 border-[#bdbdbd] bg-[#bdbdbd]" />
              <p className="text-start text-[15px] leading-relaxed">
                {t('Bảng giá của NDTStudio không được thiết lập dựa trên những tiêu chuẩn cũ mà mọi người thường thấy tại các Studio/Photographer thông thường. Mà việc phân định giá sẽ dựa trên những tiêu chuẩn của các thương hiệu cao cấp toàn cầu.')}
              </p>
            </div>

            <ServiceCategories
              categories={serviceCategories}
              openAccordions={openAccordions}
              onToggleAccordion={toggleAccordion}
            />
          </div>

          {/* Premium And Standard */}
          <div className="mx-auto mt-16 max-w-5xl md:mt-40">
            <div className="grid grid-cols-1 gap-12 md:grid-cols-2 md:gap-32">
              <div className="space-y-6">
                <h2 className="text-3xl font-bold text-[#585858] dark:text-neutral-300">Premium</h2>
                <div className="h-px w-14 border border-b-2 border-[#bdbdbd]" />
                <p className="text-[15px] leading-relaxed">
                  {t('Premium là gói dịch vụ hình ảnh cao cấp của NDTStudio. Phương châm của Premium là "Like a Stars". Các Layout Premium được sáng tạo, kiểm duyệt nghiêm ngặt trước khi xuất bản để thương mại. Hình ảnh của Premium được thiết kế phù hợp với phương châm hoàn mỹ, và tỏa sáng như một ngôi sao. Đây là phiên bản Original nhất của NDTStudio. Sử dụng những thiết bị và công nghệ cao cấp nhất trong ngành nhiếp ảnh sẽ cho phép thực hiện được những layout có độ khó cực kỳ cao như những bộ ảnh của các ngôi sao, của các idol.')}
                </p>
                <ServiceCategories
                  categories={premiumCategories}
                  openAccordions={openAccordions}
                  onToggleAccordion={toggleAccordion}
                />
              </div>
              <div className="space-y-6">
                <h2 className="text-3xl font-bold text-[#585858] dark:text-neutral-300">Standard</h2>
                <div className="h-px w-14 border border-b-2 border-[#bdbdbd]" />
                <p className="text-[15px] leading-relaxed">
                  {t('Standard là gói dịch vụ hình ảnh tiết kiệm nhất của NDTStudio. Được thiết kế để dành riêng cho những khách hàng trẻ trung, năng động. Mang trong nội tại tinh thần: "Make it easy", "Do it faster", nhưng vẫn giữ được chất lượng thuần nhất với chất lượng hình ảnh của NDTStudio. Standard làm mọi thứ trở nên đơn giản hơn để mọi người có thể dễ dàng tiếp cận hơn với nhiếp ảnh cao cấp. Sử dụng thiết bị và công nghệ cận cao cấp cho phép gói chụp thực hiện được gần như mọi concept.')}
                </p>
                <ServiceCategories
                  categories={standardCategories}
                  openAccordions={openAccordions}
                  onToggleAccordion={toggleAccordion}
                />
              </div>
            </div>
          </div>

          {/* Detail Price */}
          <div className="mx-auto my-16 max-w-6xl md:mt-40">
            <section className="mb-16 flex flex-col justify-between gap-6 rounded-2xl border border-neutral-300 p-6 md:flex-row md:items-center md:p-8 dark:border-neutral-700">
              <div>
                <h2 className="text-2xl font-bold text-[#585858] dark:text-neutral-300">{t('Bảng giá thuê studio')}</h2>
                <p className="mt-3 max-w-xl text-sm leading-6 text-neutral-600 dark:text-neutral-400">
                  {t('Phông vô cực, phông giấy và các tiện ích đi kèm. Xem giá thuê cho 2 giờ đầu và mỗi giờ tiếp theo.')}
                </p>
              </div>
              <Link
                href="/bang-gia/thue-studio"
                className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-lg bg-neutral-800 px-5 text-sm font-semibold text-white hover:bg-black focus-visible:outline-2 focus-visible:outline-offset-4 dark:bg-neutral-200 dark:text-neutral-900"
              >
                {t('Xem bảng giá thuê studio')}
              </Link>
            </section>
            <TablePricePerCategory publicCategorySlugs={publicCategorySlugs} />
          </div>
          <DividerWithText textClassName="text-[#888888] dark:text-neutral-400 text-sm" className="mb-16" />
        </div>
      </div>

      {/* JSON-LD Schemas */}
      <Script
        id="services-schema"
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeStructuredData(servicesSchema) }}
        strategy="beforeInteractive"
      />
      <Script
        id="breadcrumb-schema"
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeStructuredData(breadcrumbSchema) }}
        strategy="beforeInteractive"
      />
    </>
  )
}
