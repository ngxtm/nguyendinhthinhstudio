import type { Metadata } from 'next'
import { Geist, Geist_Mono, Inter, Montserrat } from 'next/font/google'
import localFont from 'next/font/local'
import Script from 'next/script'
import './globals.css'
import { businessProfile, createBusinessEntitySchema } from '@/config/business'
import { DEFAULT_SOCIAL_IMAGE, SITE_URL, serializeStructuredData } from '@/lib/seo'
import { STUDIO_LOGO, STUDIO_NAME } from '@/config/brand'
import { localeDetails } from '@/lib/i18n/locale'
import { getPublicLocalization, getSiteRequest } from '@/lib/i18n/server'
import { LocalizationProvider } from '@/lib/i18n/client'
import LanguageSwitcher from './components/common/LanguageSwitcher'

const geistSans = Geist({
  variable: '--font-geist-sans',
  subsets: ['latin']
})

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin']
})

const inter = Inter({
  variable: '--font-inter',
  subsets: ['latin'],
  weight: ['100', '200', '300', '400', '500', '600', '700', '800', '900']
})

const kapakana = localFont({
  src: './fonts/Kapakana-VariableFont_wght.ttf',
  variable: '--font-kapakana',
  display: 'swap'
})

const montserrat = Montserrat({
  variable: '--font-montserrat',
  subsets: ['latin'],
  weight: ['100', '200', '300', '400', '500', '600', '700', '800', '900']
})

export async function generateMetadata(): Promise<Metadata> {
  const { locale, t } = await getPublicLocalization()
  const title = t('NDTStudio - Nhiếp ảnh chuyên nghiệp')
  return {
    metadataBase: new URL(SITE_URL),
    title: {
      default: title,
      template: `%s | ${STUDIO_NAME}`
    },
    icons: {
      icon: '/favicon.jpg'
    },
    description:
      t('NDTStudio - Studio chụp ảnh chuyên nghiệp tại Việt Nam. Chuyên chụp ảnh cưới, ảnh gia đình, beauty, couple với phong cách nghệ thuật độc đáo. Đội ngũ nhiếp ảnh giàu kinh nghiệm, trang thiết bị hiện đại.'),
    keywords: [
      'chụp ảnh',
      'nhiếp ảnh',
      'studio',
      'NDTStudio',
      'ảnh cưới',
      'ảnh gia đình',
      'beauty photography',
      'couple photography',
      'chụp ảnh chuyên nghiệp',
      'studio chụp ảnh',
      'nha trang',
      'ảnh coupe',
      'chụp ảnh kỷ yếu'
    ].map(keyword => t(keyword)).join(', '),
    authors: [{ name: STUDIO_NAME }],
    creator: STUDIO_NAME,
    publisher: STUDIO_NAME,
    formatDetection: {
      email: false,
      address: true,
      telephone: true
    },
    openGraph: {
      type: 'website',
      locale: localeDetails[locale].openGraph,
      url: SITE_URL,
      siteName: STUDIO_NAME,
      title,
      description:
        t('Studio chụp ảnh chuyên nghiệp tại Nha Trang. Chuyên chụp ảnh cưới, ảnh gia đình, beauty, couple với phong cách nghệ thuật độc đáo.'),
      images: [
        {
          url: DEFAULT_SOCIAL_IMAGE,
          alt: STUDIO_NAME
        }
      ]
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description: t('Studio chụp ảnh chuyên nghiệp tại Việt Nam. Chuyên chụp ảnh cưới, ảnh gia đình, beauty, couple.'),
      creator: '@ndtstudio',
      images: [DEFAULT_SOCIAL_IMAGE]
    },
    robots: {
      index: true,
      follow: true,
      googleBot: {
        index: true,
        follow: true,
        'max-video-preview': -1,
        'max-image-preview': 'large',
        'max-snippet': -1
      }
    }
  }
}

export default async function RootLayout({
  children
}: Readonly<{
  children: React.ReactNode
}>) {
  const [{ admin }, { locale, messages, t }] = await Promise.all([getSiteRequest(), getPublicLocalization()])
  // JSON-LD for Organization
  const organizationJsonLd = {
    ...createBusinessEntitySchema({
      type: 'Organization',
      sameAs: [
        // Thêm các social media links sau
        'https://www.facebook.com/nguyendinhthinhstudio',
        'https://instagram.com/nguyendinhthinh.foto',
        'https://www.tiktok.com/@nguyendinhthinhstudio'
      ]
    }),
    '@id': businessProfile.id,
    name: businessProfile.brandName,
    url: SITE_URL,
    logo: `${SITE_URL}${STUDIO_LOGO}`,
    description: t('Studio chụp ảnh chuyên nghiệp tại Việt Nam'),
    inLanguage: locale
  }

  // suppressHydrationWarning: IntroLoader gắn data-intro lên <html> trước khi hydrate.
  return (
    <html lang={locale} data-scroll-behavior="smooth" suppressHydrationWarning>
      <body
        className={`${geistSans.variable} ${geistMono.variable} ${inter.variable} ${kapakana.variable} ${montserrat.variable} antialiased`}
      >
        {admin ? children : (
          <LocalizationProvider locale={locale} messages={messages}>
            {children}
            <LanguageSwitcher />
          </LocalizationProvider>
        )}

        <Script
          id="organization-schema"
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeStructuredData(organizationJsonLd) }}
        />
      </body>
    </html>
  )
}
