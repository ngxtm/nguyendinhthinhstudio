'use client'

import { useLocalization } from '@/lib/i18n/client'
import DividerWithText from '@/app/components/common/DividerWithText'
import { FaRegCheckCircle } from 'react-icons/fa'
import { IoMdCloseCircleOutline } from 'react-icons/io'
import Link from 'next/link'
import { pricingCardGridClass } from '@/lib/pricing'
import EmptyPricing from '../../components/EmptyPricing'

const priceFormatter = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 3 })

interface ServiceItem {
  id: string
  content: string
  isActive?: boolean
  angleLable?: string
  translations?: Partial<Record<string, string>>
}

interface SubCard {
  title: string
  price: number
  services: ServiceItem[]
  subContent?: string
  angleLable?: string
  isPerPerson?: boolean
}

interface PricingPackage {
  id: string
  title: string
  type: string
  services: ServiceItem[]
  angleLable: string
  offMain?: boolean
  subContent: string
  subCard: SubCard[]
}

interface PricingModelProps {
  pricingPackages: PricingPackage[]
}

export default function PricingModel({ pricingPackages }: Readonly<PricingModelProps>) {
  const { t, locale } = useLocalization()
  // Admin-entered translation first, then the static catalog, then the Vietnamese source.
  const line = (service: ServiceItem) => service.translations?.[locale]?.trim() || t(service.content)
  if (pricingPackages.length === 0) return <EmptyPricing />
  return (
    <>
      {pricingPackages?.map(item => (
        <div key={item.id} className="space-y-6">
          <DividerWithText
            text="NDTStudio"
            textClassName="text-[#888888] dark:text-neutral-400 text-sm md:text-base"
            className="px-1.5"
          />
          {!item.offMain && (
            <div className="relative">
              {/* Overlay màu xám full width */}
              <div className="bg-opacity-30 pointer-events-none absolute -inset-y-2 left-1/2 z-10 min-w-[100vw] -translate-x-1/2 bg-[#d8d8d8] dark:bg-neutral-800" />

              {/* Div giới thiệu chính */}
              <div className="relative z-20 flex flex-col gap-2 space-y-3 overflow-hidden rounded-3xl border-2 border-black md:gap-4">
                {/* Label chéo góc */}
                <div
                  className={`absolute top-3 z-20 rotate-45 bg-white px-14 py-1 text-xs text-[11px] font-bold text-neutral-600 md:top-5 md:px-16 md:text-[14px] dark:bg-neutral-950 dark:text-neutral-300 ${item.angleLable === 'PRIVATE' ? '-right-15' : '-right-13'} `}
                >
                  {t(item.angleLable)}
                </div>

                <div className="text-center">
                  <p className="mt-7 mb-0 text-xl font-bold md:text-2xl">{t(item.title)}</p>
                  <h3 className="mb-0 text-5xl font-bold md:text-7xl">{t(item.type)}</h3>
                </div>

                <div className="z-20 mb-0 flex flex-col items-center">
                  {item.services.map(service => (
                    <div key={service.id}>
                      <p className="flex items-center gap-1.5 text-xs leading-6 font-bold text-[#585858] md:text-base dark:text-neutral-300">
                        {service.isActive ? (
                          <FaRegCheckCircle className="h-3.5 w-3.5 text-black md:h-[18px] md:w-[18px] dark:text-neutral-100" />
                        ) : (
                          <IoMdCloseCircleOutline className="h-4 w-4 text-black md:h-[21px] md:w-[21px] dark:text-neutral-100" />
                        )}
                        {line(service)}
                      </p>
                    </div>
                  ))}
                </div>

                <p className="z-20 mt-2 px-2 py-2 text-center text-xs font-semibold text-[#888888] md:px-10 md:py-4 md:text-base dark:text-neutral-400">
                  {t(item.subContent)}
                </p>
              </div>
            </div>
          )}
          <div className={`${pricingCardGridClass(item.subCard.length)} text-center`}>
            {item.subCard.map(card => (
              <div
                key={card.title}
                className={`relative z-20 flex w-full flex-col overflow-hidden rounded-xl border-2 border-[#888888]`}
              >
                {/* Label chéo góc */}
                {card.angleLable && (
                  <div className="absolute top-5 -right-17 z-20 rotate-45 bg-[#d8d8d8] px-16 py-1 text-xs text-[10px] font-bold text-[#585858] dark:bg-neutral-800 dark:text-neutral-300">
                    {t(card.angleLable)}
                  </div>
                )}
                <div className="flex-1 space-y-8 px-6 py-4">
                  <div>
                    <h4 className="pt-4 text-2xl font-bold">{t(card.title)}</h4>
                    <p className={`gap-0.5 text-7xl font-bold ${card.angleLable ? 'gold-sparkle' : ''}`}>
                      {priceFormatter.format(card.price)}{' '}
                      <span className="-ml-5 text-sm">k{card.isPerPerson ? t('/người') : ''}</span>{' '}
                    </p>
                  </div>
                  <div>
                    {card.services.map(service => (
                      <div key={service.id} className="text-center">
                        <p className="text-sm font-bold text-[#585858] md:text-[15px] dark:text-neutral-300">
                          {line(service)}
                        </p>
                      </div>
                    ))}
                  </div>
                  <p className="text-sm font-bold text-neutral-600 md:text-[15px] dark:text-neutral-400">
                    {card.subContent && t(card.subContent)}
                  </p>
                </div>
                <Link
                  href="/lien-he#ho-tro-nhanh"
                  className="block w-full bg-[#cccccc] py-4 text-center font-semibold text-[#585858] transition-colors hover:bg-neutral-700 hover:text-white dark:bg-neutral-800 dark:text-neutral-300 dark:hover:bg-neutral-700"
                >
                  {t('Đặt lịch')}
                </Link>
              </div>
            ))}
          </div>
        </div>
      ))}
    </>
  )
}
