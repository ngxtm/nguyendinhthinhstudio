import { businessProfile } from '@/config/business'
import { getPublicLocalization } from '@/lib/i18n/server'
import Link from 'next/link'
import SocialLinks from './SocialLinks'

export default async function Footer() {
  const { t } = await getPublicLocalization()
  return (
    <footer className="bg-[#54595f] pt-16 pb-8 w-full">
      {/* Logo */}
      <div className="mb-16 text-center">
        <h1 className="font-montserrat text-white text-4xl md:text-5xl lg:text-7xl">NDTStudio</h1>
      </div>

      {/* Main Content */}
      <div className="mx-auto px-8 max-w-6xl">
        <div className="gap-12 md:gap-24 grid grid-cols-1 md:grid-cols-2">
          {/* Left Column - Contact Info */}
          <div>
            <h2 className="mb-8 font-semibold text-white md:text-md text-sm lg:text-lg tracking-wider">
              {t('LIÊN HỆ CHÚNG TÔI')}
            </h2>
            <div className="space-y-6">
              {businessProfile.email && (
                <div className="flex items-start space-x-4">
                  <div className="flex-shrink-0 mt-0.5 w-5 h-5">
                    <svg className="fill-white w-full h-full" viewBox="0 0 24 24">
                      <path d="M20 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 4l-8 5-8-5V6l8 5 8-5v2z" />
                    </svg>
                  </div>
                  <a
                    href={`mailto:${businessProfile.email}`}
                    className="text-gray-300 md:text-md hover:text-white text-sm lg:text-lg leading-relaxed transition-colors"
                  >
                    {t('Liên hệ email')}
                  </a>
                </div>
              )}

              <div className="flex items-start space-x-4">
                <div className="flex-shrink-0 mt-0.5 w-5 h-5">
                  <svg className="fill-white w-full h-full" viewBox="0 0 24 24">
                    <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z" />
                  </svg>
                </div>
                <a
                  href="https://www.facebook.com/nguyendinhthinhstudio"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-gray-300 md:text-md hover:text-white text-sm lg:text-lg leading-relaxed transition-colors"
                >
                  Facebook Fanpage
                </a>
              </div>

              <div className="flex items-start space-x-4">
                <div className="flex-shrink-0 mt-0.5 w-5 h-5">
                  <svg className="fill-white w-full h-full" viewBox="0 0 24 24">
                    <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z" />
                  </svg>
                </div>
                <Link
                  href="/lien-he"
                  className="text-gray-300 md:text-md hover:text-white text-sm lg:text-lg leading-relaxed transition-colors"
                >
                  {t('Showroom ở Việt Nam')}
                </Link>
              </div>
            </div>
          </div>

          {/* Right Column - Terms & Privacy */}
          <div>
            <h2 className="mb-8 font-semibold text-white md:text-md text-sm lg:text-lg tracking-wider">
              {t('ĐIỀU KHOẢN & CHÍNH SÁCH')}
            </h2>
            <div className="space-y-4">
              <Link
                href="/gioi-thieu/chinh-sach"
                className="block text-gray-300 md:text-md hover:text-white text-sm lg:text-lg transition-colors"
              >
                {t('Điều khoản dịch vụ')}
              </Link>
              <Link
                href="/gioi-thieu/chinh-sach"
                className="block text-gray-300 md:text-md hover:text-white text-sm lg:text-lg transition-colors"
              >
                {t('Chính sách bảo hành')}
              </Link>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Section */}
      <div className="mx-auto mt-16 px-8 pt-8 border-gray-600 border-t max-w-6xl">
        <div className="flex md:flex-row flex-col justify-between items-center">
          {/* Copyright */}
          <p className="mb-4 md:mb-0 text-gray-400 text-sm">
            {t('© 2024 NDTStudio. Bảo lưu mọi quyền.')}
          </p>

          <SocialLinks />
        </div>
      </div>
    </footer>
  )
}
