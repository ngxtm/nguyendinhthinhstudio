'use client'

import { useLocalization } from '@/lib/i18n/client'
import { useCallback, useEffect, useState } from 'react'
import HomePhoto from './HomePhoto'
import type { HomeImage } from '@/config/images'

import useHoverEffect from '@/app/hooks/useHoverEffect'
import Link from 'next/link'

interface HeroProps {
  autoPlayInterval?: number
  images: HomeImage[]
}

const AppHero: React.FC<HeroProps> = ({ autoPlayInterval = 4000, images }) => {
  const { t } = useLocalization()
  const [currentImageIndex, setCurrentImageIndex] = useState(0)

  const nextImage = useCallback(() => {
    setCurrentImageIndex(prevIndex => (prevIndex === images.length - 1 ? 0 : prevIndex + 1))
  }, [images.length])

  useEffect(() => {
    if (images.length <= 1) return

    const interval = setInterval(nextImage, autoPlayInterval)
    return () => clearInterval(interval)
  }, [nextImage, images.length, autoPlayInterval])

  const hoverEffect = useHoverEffect({
    enableScale: true,
    enableShadow: true,
    enableSlideUp: true
  })

  const getObjectPosition = (index: number): string => {
    if (index === 1) return 'center center'
    if (index === 2) return 'center 35%'
    return 'center 20%'
  }

  return (
    <section
      className="relative h-[40vh] w-full overflow-hidden sm:h-[70vh] md:h-[80vh] lg:h-[88vh] xl:h-[94vh]"
      aria-label={t('Hero section')}
    >
      <div className="absolute inset-0">
        {images.map((image, index) => {
          const nextIndex = currentImageIndex === images.length - 1 ? 0 : currentImageIndex + 1
          const shouldRender = index === currentImageIndex || index === nextIndex

          if (!shouldRender) return null

          return (
            <div
              key={image.fallback}
              className={`absolute inset-0 transition-opacity duration-1000 ease-in-out ${
                index === currentImageIndex ? 'opacity-100' : 'opacity-0'
              }`}
            >
              <HomePhoto
                image={image}
                alt={`Hero Image ${index + 1}`}
                sizes="100vw"
                priority={index === 0}
                style={{
                  objectPosition: getObjectPosition(index)
                }}
              />
            </div>
          )
        })}
      </div>

      <div className="absolute inset-0 bg-black/30" />

      <div className="relative z-10 flex h-full items-center justify-start px-4 sm:px-6 md:px-8 lg:px-12">
        <div className="flex flex-col gap-3 sm:flex-row sm:gap-4 md:ml-2 lg:ml-6 xl:ml-10">
          <Link
            href="/lien-he#ho-tro-nhanh"
            className="rounded-lg bg-white px-4 py-2 text-sm font-medium text-black transition-colors hover:bg-gray-100 sm:px-5 sm:py-2.5 sm:text-base md:px-6 md:py-3"
          >
            {t('Đặt lịch')}
          </Link>
          <Link
            href="/bang-gia"
            className={hoverEffect.getButtonClasses('px-4 py-2 text-sm sm:px-5 sm:py-2.5 sm:text-base md:px-6 md:py-3')}
            onMouseEnter={hoverEffect.handleMouseEnter}
            onMouseLeave={hoverEffect.handleMouseLeave}
            onFocus={hoverEffect.handleMouseEnter}
            onBlur={hoverEffect.handleMouseLeave}
          >
            <span className={hoverEffect.getSpanClasses()}></span>
            <span className={hoverEffect.getTextClasses()}>{t('Bảng Giá')}</span>
          </Link>
        </div>
      </div>
    </section>
  )
}

export default AppHero
