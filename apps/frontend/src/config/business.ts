import { absoluteUrl } from '@/lib/seo'
import { STUDIO_NAME } from './brand'

const address = {
  '@type': 'PostalAddress',
  streetAddress: '01 Đ. Số 7, Khu đô thị Hà Quang 2',
  addressLocality: 'Nha Trang',
  addressRegion: 'Khánh Hòa',
  postalCode: '650000',
  addressCountry: 'VN'
} as const

const openingHours = {
  '@type': 'OpeningHoursSpecification',
  dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
  opens: '07:00',
  closes: '17:00'
} as const

export const businessProfile = {
  id: absoluteUrl('/#business'),
  displayName: STUDIO_NAME,
  brandName: STUDIO_NAME,
  telephone: '+84983885473',
  telephoneDisplay: '0983 885 473',
  zaloUrl: 'https://zalo.me/0983885473',
  // Email links stay hidden until the studio confirms an address that receives mail.
  email: null as string | null,
  address,
  addressDisplay: '01 Đ. Số 7, Khu đô thị Hà Quang 2, Nha Trang, Khánh Hòa, Việt Nam',
  openingHours,
  openingHoursDisplay: '07:00 - 17:00 (Thứ 2 - Chủ nhật)',
  social: {
    // Social accounts remain page-owned until the two existing sets are confirmed.
    approvedSameAs: [] as readonly string[]
  }
} as const

export function createBusinessEntitySchema({
  type,
  sameAs
}: {
  type: 'Organization' | 'LocalBusiness'
  sameAs: readonly string[]
}) {
  return {
    '@context': 'https://schema.org',
    '@type': type,
    '@id': businessProfile.id,
    name: businessProfile.displayName,
    url: absoluteUrl('/'),
    telephone: businessProfile.telephone,
    address: { ...businessProfile.address },
    openingHoursSpecification: [
      {
        ...businessProfile.openingHours,
        dayOfWeek: [...businessProfile.openingHours.dayOfWeek]
      }
    ],
    sameAs: [...sameAs]
  }
}
